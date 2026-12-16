#!/usr/bin/env python3
"""
Export the tabs the history importer reads from downloaded season workbooks.

Download each "MNL - <Season>" Google Sheet as .xlsx into one folder, named
after the season id used in src/import/history/seasons.ts
(fall-2016.xlsx, spring-2017.xlsx, ...), then run:

    python3 scripts/export-history-tabs.py <folder-with-xlsx> data/history

Only stats, schedule and game-log tabs are exported. The Sub List tab (which
holds contact details) and every ledger/dues sheet are never read.
"""
import csv
import datetime
import os
import re
import sys

import openpyxl

SCHEDULE_COLS = ['Week', 'Date', 'Time', 'Ice', 'Home Team', 'Away Team', 'Home Score', 'Away Score']
LOG_COLS = ['Date', 'Time', 'Team', 'VS', 'Player', 'Round', 'Salary', 'Pos', '#', 'GP', 'Goals',
            'Assists', '2nd Assist', 'PIMs', 'W', 'L', 'Overtime?', 'GA', 'ENGA', 'SO']

# output file -> candidate tab names (first match wins)
TABS = {
    'stats.csv': ['Regular Season Stats', 'Spring Stats'],
    'playoff-stats.csv': ['Playoff Stats', 'Playoff Stats '],
    'schedule.csv': ['Schedule'],
    'game-log.csv': ['Game Log'],
    'playoff-game-log.csv': ['Playoff Game Log', 'Playoff Log'],
}


def cell(v):
    if v is None:
        return ''
    if isinstance(v, datetime.datetime):
        return v.strftime('%Y-%m-%d') if v.hour == 0 and v.minute == 0 else v.strftime('%H:%M')
    if isinstance(v, datetime.time):
        return v.strftime('%H:%M')
    if isinstance(v, float) and v == int(v):
        return str(int(v))
    if isinstance(v, bool):
        return 'TRUE' if v else 'FALSE'
    return str(v).strip()


def select(rows, header_row, wanted, stop_at_blank=False):
    header = [cell(h) for h in rows[header_row]]
    idx, seen = [], set()
    for i, h in enumerate(header):
        if stop_at_blank and h == '' and idx:
            break
        name = h or ('Week' if i == 0 and 'Week' in wanted else '')
        if name in wanted and name not in seen:
            seen.add(name)
            idx.append((i, name))
    out = [[n for _, n in idx]]
    for r in rows[header_row + 1:]:
        vals = [cell(r[i]) if i < len(r) else '' for i, _ in idx]
        if any(vals):
            out.append(vals)
    return out


def export(xlsx, outdir):
    wb = openpyxl.load_workbook(xlsx, data_only=True)
    titles = {ws.title: ws for ws in wb.worksheets}
    os.makedirs(outdir, exist_ok=True)
    for fname, names in TABS.items():
        ws = next((titles[n] for n in names if n in titles), None)
        if ws is None:
            continue
        rows = [list(r) for r in ws.iter_rows(values_only=True)]
        if fname == 'schedule.csv':
            out = select(rows, 0, SCHEDULE_COLS)
            # stray tables below the schedule have no date in column 2
            di = out[0].index('Date')
            out = [out[0]] + [r for r in out[1:] if re.match(r'\d{4}-\d\d-\d\d', r[di])]
        elif fname.endswith('game-log.csv'):
            hr = next((i for i, r in enumerate(rows[:6]) if cell(r[0] if r else None) == 'Date'), None)
            if hr is None:
                continue
            out = select(rows, hr, LOG_COLS, stop_at_blank=True)
            out = [out[0]] + [r for r in out[1:] if re.match(r'\d{4}-\d\d-\d\d', r[0])]
        else:
            hr = next((i for i, r in enumerate(rows[:12]) if cell(r[0] if r else None) == 'Rank'), None)
            if hr is None:
                continue
            out = [[cell(c) for c in r] for r in rows[hr:]]
            width = max(len(r) for r in out)
            out = [r + [''] * (width - len(r)) for r in out]
            while width and not any(r[width - 1] for r in out):
                width -= 1
            out = [r[:width] for r in out]
        with open(os.path.join(outdir, fname), 'w', newline='') as f:
            csv.writer(f).writerows(out)


if __name__ == '__main__':
    src, dest = sys.argv[1], sys.argv[2]
    for fn in sorted(os.listdir(src)):
        if fn.endswith('.xlsx') and fn != 'aggregation.xlsx':
            export(os.path.join(src, fn), os.path.join(dest, fn[:-5]))
