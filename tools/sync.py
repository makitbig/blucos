#!/usr/bin/env python3
"""Copy the shared Blucos game list into every game.

Writes www/blucos-games.js (loader + games.json bundled as the offline fallback), the other games'
icons (www/assets/more/<id>.png), and the share-card frame (www/blucos-share.js) into each game repo. The game repos are expected next to this repo
(../hatch-bingo, ../evolution-2048, ...). Run it after changing games.json, then commit in each game.

Adding a game: put its 120px icon in icons/, add it to games.json and GAMES below, push this repo
(the games already in stores pick it up from the web), then run this script for the next app updates.
"""
import json
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
GAMES = {  # id in games.json -> game repo folder next to this repo
    'hatchbingo': 'hatch-bingo',
    'evolution2048': 'evolution-2048',
    'fossildig': 'fossil-dig',
    'starfall': 'starfall',
    'petalgarden': 'petal-garden',
}


def main():
    data = json.loads((ROOT / 'games.json').read_text())
    ids = [g['id'] for g in data['games']]
    for g in data['games']:
        assert (ROOT / g['icon']).is_file(), f"missing icon {g['icon']}"
    # Unreleased games ("hidden": true, e.g. Hatch Bingo on hold) never go into the apps: a hidden entry in an app's
    # code read as a feature hidden from App Review (Guideline 5.6, YK 2026-12-22). The website keeps games.json whole.
    data = {**data, 'games': [g for g in data['games'] if not g.get('hidden')]}
    ids = [g['id'] for g in data['games']]
    template = (ROOT / 'tools' / 'blucos-games.template.js').read_text()
    js = template.replace('/*BUNDLED*/null', json.dumps(data, ensure_ascii=False, separators=(',', ':')))
    only = set(sys.argv[1:])  # optional game ids: sync just those (e.g. `sync.py hatchbingo`)
    for gid, folder in GAMES.items():
        if only and gid not in only:
            continue
        www = ROOT.parent / folder / 'www'
        if not www.is_dir():
            print(f'skip {gid}: {www} not found', file=sys.stderr)
            continue
        (www / 'blucos-games.js').write_text(js)
        shutil.copyfile(ROOT / 'tools' / 'blucos-share.js', www / 'blucos-share.js')  # share-card frame (CARDS.md)
        shutil.copyfile(ROOT / 'tools' / 'blucos-sounds.js', www / 'blucos-sounds.js')  # end-of-round sounds
        shutil.copyfile(ROOT / 'tools' / 'blucos-langs.js', www / 'blucos-langs.js')  # language picker standard
        shutil.copyfile(ROOT / 'tools' / 'blucos-back.js', www / 'blucos-back.js')  # Android back button
        share = www / 'assets' / 'share'
        share.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(ROOT / 'brand' / 'blucos-logo.png', share / 'blucos-logo.png')
        more = www / 'assets' / 'more'
        more.mkdir(parents=True, exist_ok=True)
        for other in data['games']:
            if other['id'] != gid:
                shutil.copyfile(ROOT / other['icon'], more / f"{other['id']}.png")
        for stale in more.glob('*.png'):   # icons of games no longer in the apps' list (hidden or removed)
            if stale.stem not in ids or stale.stem == gid:
                stale.unlink()
        print(f'{gid}: www/blucos-games.js + blucos-share.js + blucos-sounds.js + blucos-langs.js + blucos-back.js + logo + {len(ids) - 1} icons')


if __name__ == '__main__':
    main()
