from typing import Annotated

from fastapi import APIRouter, Depends

from bounce import sessions, workshop
from bounce.forms import Confirmation, Handover, Landing, SessionStart, Suggestion, ThrowIn
from bounce.storage import code_with, fetch_zone, profile_detail
from infra.auth import access
from infra.db import tx
from infra.queue import enqueue

router = APIRouter()
JOBS = {'bounce-tune': workshop.generate}
Reader = Annotated[dict, Depends(access())]
Operator = Annotated[dict, Depends(access('operator','admin'))]
Supervisor = Annotated[dict, Depends(access('admin'))]


@router.get('/zones')
def zones(_user: Reader):
    with tx() as db:
        return db.all('SELECT * FROM court_zones ORDER BY code')


@router.get('/observations')
def observation_book(_user: Reader):
    with tx() as db:
        return {
            'reference': db.one(
                '''SELECT COUNT(*) AS samples, COUNT(DISTINCT sweep_code) AS sweeps
                   FROM feed_observations WHERE profile_code IS NULL''',
            ),
            'recent': db.all(
                '''SELECT * FROM feed_observations
                   ORDER BY CASE WHEN profile_code IS NULL THEN 1 ELSE 0 END, recorded_at DESC, code
                   LIMIT 30''',
            ),
        }


@router.get('/profiles')
def profiles(_user: Reader):
    with tx() as db:
        return db.all('SELECT * FROM dial_profiles ORDER BY proposed_at DESC, code')


@router.get('/profiles/{code}')
def view_profile(code: str, _user: Reader):
    with tx() as db:
        return profile_detail(db, code)


@router.post('/zones/{code}/suggest', status_code=202)
def tune(code: str, form: Suggestion, user: Operator):
    with tx() as db:
        fetch_zone(db, code)
    key = code_with('DP')
    payload = {**form.model_dump(mode='json'), 'code': key, 'zone': code, 'actor': user['email']}
    return {'id': enqueue('bounce-tune', payload), 'code': key}


@router.post('/profiles/{code}/trials', status_code=201)
def record_ball(code: str, form: Landing, _user: Operator):
    with tx() as db:
        return workshop.add_trial(db, code, form)


@router.post('/profiles/{code}/lock')
def lock(code: str, user: Supervisor):
    with tx() as db:
        return workshop.lock_profile(db, code, user['email'])


@router.post('/profiles/{code}/handover')
def hand(code: str, form: Handover, _user: Operator):
    with tx() as db:
        return workshop.handover(db, code, form.coach)


@router.post('/profiles/{code}/retire')
def retire(code: str, _user: Supervisor):
    with tx() as db:
        return workshop.retire(db, code)


@router.get('/profiles/{code}/sessions')
def sessions_of_profile(code: str, _user: Reader):
    with tx() as db:
        return sessions.list_sessions(db, code)


@router.post('/profiles/{code}/sessions', status_code=201)
def start_session(code: str, form: SessionStart, user: Operator):
    with tx() as db:
        return sessions.start_session(db, code, form.label, user['email'])


@router.get('/sessions/{code}')
def view_session(code: str, _user: Reader):
    with tx() as db:
        return sessions.session_detail(db, code)


@router.post('/sessions/{code}/balls', status_code=201)
def record_throw(code: str, form: ThrowIn, user: Operator):
    with tx() as db:
        return sessions.record_ball(db, code, form, user['email'])


@router.post('/sessions/{code}/confirm')
def confirm(code: str, form: Confirmation, user: Operator):
    with tx() as db:
        return sessions.confirm_balls(db, code, form.balls, user['email'])
