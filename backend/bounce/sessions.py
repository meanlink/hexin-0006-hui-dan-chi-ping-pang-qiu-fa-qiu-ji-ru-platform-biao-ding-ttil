"""Coach handover sessions.

After a preset is handed over the coach records the balls of each training
session by ball number.  The rows are always interpreted in ball-number order,
so a late record is stored back at its original number.  A gap in the numbering
or a ball that is not off by at least eight centimetres breaks the streak.
Three consecutive balls off in the same direction form one alarm and a maximal
streak is only reported once.

Confirmations are kept per observed ball, never per range.  A ball patched into
a gap is therefore still pending even when both sides of the gap had already
been confirmed.  The confirmation request names the exact balls the coach saw;
balls inserted concurrently are not part of that snapshot and stay pending.
"""

from fastapi import HTTPException

from .constants import ALARM_STREAK, DEVIATION_CM, ProfileState, Trend
from .storage import code_with, fetch_profile


def fetch_session(db, code, lock=False):
    suffix = ' FOR UPDATE' if lock else ''
    session = db.one(f'SELECT * FROM handover_sessions WHERE code=%s{suffix}', (code,))
    if session is None:
        raise HTTPException(404, '实打场次不存在。')
    return session


def ball_trend(observed_x, baseline_x, threshold=DEVIATION_CM):
    """Classify a landing against the handover prediction.

    Returns the side and the signed distance-to-net offset.  Exactly eight
    centimetres in either direction is a deviation ("至少八厘米").
    """
    offset = float(observed_x) - float(baseline_x)
    if offset >= threshold:
        return Trend.MORE, offset
    if offset <= -threshold:
        return Trend.LESS, offset
    return Trend.STEADY, offset


def analyse(balls, baseline_x):
    """Enrich balls and derive same-direction streaks and alarms.

    Balls are ordered by ball number.  A steady ball and a missing ball number
    both end the current streak.  A late ball inserted into a gap can therefore
    join the two neighbouring streaks into a single segment again.
    """
    ordered = []
    for row in sorted(balls, key=lambda item: item['ball_no']):
        side, offset = ball_trend(row['observed_x'], baseline_x)
        item = dict(row)
        item['offset_cm'] = round(offset, 2)
        item['trend'] = side
        item['deviation'] = side != Trend.STEADY
        item['confirmed'] = row.get('confirmed_at') is not None
        ordered.append(item)

    segments = []
    current = None
    for item in ordered:
        if item['trend'] == Trend.STEADY:
            current = None
            continue
        if (current is not None and current['side'] == item['trend']
                and item['ball_no'] == current['balls'][-1]['ball_no'] + 1):
            current['balls'].append(item)
        else:
            current = {'side': item['trend'], 'balls': [item]}
            segments.append(current)

    for segment in segments:
        segment['start_ball'] = segment['balls'][0]['ball_no']
        segment['end_ball'] = segment['balls'][-1]['ball_no']
        segment['count'] = len(segment['balls'])
        segment['ball_nos'] = [ball['ball_no'] for ball in segment['balls']]
        segment['codes'] = [ball['code'] for ball in segment['balls']]
        segment['pending'] = [ball['code'] for ball in segment['balls'] if not ball['confirmed']]
        segment['confirmed'] = segment['count'] - len(segment['pending'])
        # A maximal streak reports one alarm, no matter how many balls follow.
        segment['alarm'] = segment['count'] >= ALARM_STREAK

    alarms = [{
        'side': segment['side'],
        'start_ball': segment['start_ball'],
        'end_ball': segment['end_ball'],
        'count': segment['count'],
        'ball_nos': segment['ball_nos'],
        'codes': segment['codes'],
    } for segment in segments if segment['alarm']]
    return ordered, segments, alarms


def session_detail(db, code):
    session = fetch_session(db, code)
    balls = db.all(
        'SELECT * FROM landing_throws WHERE session_code=%s ORDER BY ball_no, code',
        (code,),
    )
    ordered, segments, alarms = analyse(balls, session['baseline_x'])
    events = db.all(
        '''SELECT code, actor, confirmed_at FROM landing_confirmations
           WHERE session_code=%s ORDER BY confirmed_at, code''',
        (code,),
    )
    for event in events:
        event['balls'] = db.all(
            '''SELECT ball_no, observation_code AS code FROM landing_confirmation_balls
               WHERE confirmation_code=%s ORDER BY ball_no''',
            (event['code'],),
        )
    present = {ball['ball_no'] for ball in ordered}
    missing = [number for number in range(1, (max(present) if present else 0) + 1)
               if number not in present]
    return {
        'session': session,
        'baseline_x': session['baseline_x'],
        'baseline_y': session['baseline_y'],
        'balls': ordered,
        'segments': segments,
        'alarms': alarms,
        'confirmations': events,
        'missing_ball_nos': missing,
    }


def start_session(db, profile_code, label, actor):
    profile = fetch_profile(db, profile_code, lock=True)
    if profile['state'] != ProfileState.HANDED:
        raise HTTPException(409, '预设尚未交给教练，不能开始实打记录。')
    count = db.one('SELECT COUNT(*) AS n FROM handover_sessions WHERE profile_code=%s',
                   (profile_code,))['n']
    code = code_with('HS')
    # The baseline is the prediction the coach received at handover time.
    db.execute(
        '''INSERT INTO handover_sessions
           (code,profile_code,label,baseline_x,baseline_y,started_by)
           VALUES (%s,%s,%s,%s,%s,%s)''',
        (code, profile_code, label or f'第 {count + 1} 场',
         profile['predicted_x'], profile['predicted_y'], actor),
    )
    return session_detail(db, code)


def list_sessions(db, profile_code):
    profile = fetch_profile(db, profile_code)
    codes = db.all(
        'SELECT code FROM handover_sessions WHERE profile_code=%s ORDER BY started_at, code',
        (profile_code,),
    )
    return {'profile': profile,
            'sessions': [session_detail(db, row['code']) for row in codes]}


def record_ball(db, session_code, form, actor):
    fetch_session(db, session_code, lock=True)
    # Serialise every update of a session through its row lock, then take a
    # fresh locking view of the balls so the late flag is computed on the
    # latest committed numbering.
    rows = db.all('SELECT ball_no FROM landing_throws WHERE session_code=%s FOR UPDATE',
                  (session_code,))
    if any(row['ball_no'] == form.ball_no for row in rows):
        raise HTTPException(409, f'{form.ball_no} 号球已有落点记录。')
    late = any(row['ball_no'] > form.ball_no for row in rows)
    db.execute(
        '''INSERT INTO landing_throws
           (code,session_code,ball_no,observed_x,observed_y,entered_late,recorded_by)
           VALUES (%s,%s,%s,%s,%s,%s,%s)''',
        (code_with('LT'), session_code, form.ball_no, form.observed_x, form.observed_y,
         late, actor),
    )
    return session_detail(db, session_code)


def confirm_balls(db, session_code, codes, actor):
    """Confirm exactly the balls named by the coach.

    The list is the snapshot rendered on the coach's page.  A ball inserted by
    a concurrent patch is not in the list, so it is not confirmed even when its
    ball number falls inside the same streak.
    """
    fetch_session(db, session_code, lock=True)
    wanted = list(dict.fromkeys(codes))
    rows = db.all('SELECT * FROM landing_throws WHERE session_code=%s FOR UPDATE',
                  (session_code,))
    matched = [row for row in rows if row['code'] in set(wanted)]
    if not matched:
        raise HTTPException(409, '没有可确认的落点记录。')
    fresh = [row for row in matched if row['confirmed_at'] is None]
    if fresh:
        event = code_with('CF')
        db.execute(
            '''INSERT INTO landing_confirmations (code,session_code,actor)
               VALUES (%s,%s,%s)''',
            (event, session_code, actor),
        )
        for row in fresh:
            db.execute(
                '''INSERT INTO landing_confirmation_balls
                   (confirmation_code,observation_code,ball_no)
                   VALUES (%s,%s,%s)''',
                (event, row['code'], row['ball_no']),
            )
            db.execute(
                '''UPDATE landing_throws
                   SET confirmed_at=CURRENT_TIMESTAMP,confirmed_by=%s
                   WHERE code=%s''',
                (actor, row['code']),
            )
    return session_detail(db, session_code)


def confirmations(db, session_code):
    fetch_session(db, session_code)
    return session_detail(db, session_code)['confirmations']
