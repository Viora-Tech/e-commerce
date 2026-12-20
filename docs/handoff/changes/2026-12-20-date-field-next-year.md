# Date fields can pick next year

The calendar's year dropdown made it stop at December of this year, so no admin date field could
take a 2027 date (found on a pre-order campaign's Expected ship date). `DateField` now gives the
calendar a last month: its `max`, else ten years ahead.
