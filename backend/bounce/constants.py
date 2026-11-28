from enum import StrEnum


class Mount(StrEnum):
    LEFT = 'left'
    CENTER = 'center'
    RIGHT = 'right'


class Feed(StrEnum):
    FLAT = 'flat'
    TOPSPIN = 'topspin'


class ProfileState(StrEnum):
    DRAFT = 'draft'
    LOCKED = 'locked'
    HANDED = 'handed'
    RETIRED = 'retired'


TOLERANCE_CM = 14
REPEAT_COUNT = 3

# Handover sessions: a ball deviates by this much from the handed-over
# distance-to-net prediction (in either direction), and this many consecutive
# same-direction deviations raise one alarm.
DEVIATION_CM = 8
ALARM_STREAK = 3


class Trend(StrEnum):
    MORE = 'more'
    LESS = 'less'
    STEADY = 'steady'
