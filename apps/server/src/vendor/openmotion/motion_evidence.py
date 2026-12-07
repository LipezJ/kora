"""Collect independent OpenMotion tracks and an optional frame-difference map."""

import argparse
import json
from pathlib import Path

from measure_motion import measure_video
from register_motion import rectangle


def change_map(filename, start, end, output):
    import cv2
    import numpy as np

    capture = cv2.VideoCapture(str(filename))
    anchor = previous = accumulated = None
    pairs = 0
    try:
        capture.set(cv2.CAP_PROP_POS_MSEC, start * 1000)
        while True:
            ok, image = capture.read()
            if not ok or capture.get(cv2.CAP_PROP_POS_MSEC) > end * 1000 + 1:
                break
            width = min(image.shape[1], 720)
            image = cv2.resize(image, (width, round(image.shape[0] * width / image.shape[1])))
            gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
            if previous is None:
                anchor = image
                accumulated = np.zeros(gray.shape, dtype=np.float32)
            else:
                accumulated += np.maximum(cv2.absdiff(gray, previous).astype(np.float32) - 4, 0)
                pairs += 1
            previous = gray
    finally:
        capture.release()
    if pairs == 0:
        return False
    intensity = np.minimum(accumulated / pairs / 15, 1)
    heat = cv2.applyColorMap(np.uint8(intensity * 255), cv2.COLORMAP_TURBO)
    alpha = intensity[..., None] * .85
    return bool(cv2.imwrite(str(output), np.uint8(anchor * (1 - alpha) + heat * alpha)))




def describe_rotation(result, axis_requested):
    rows = result.get('samples', [])
    reliable = [row for row in rows if row.get('rotationDeg') is not None
                and (not axis_requested or row.get('axis') is not None)]
    if len(reliable) < 2 or reliable[0] is not rows[0]:
        return {'status': 'unresolved', 'reason': 'Insufficient reliable orientation measurements.'}
    first = reliable[0]
    peak = max(reliable[1:], key=lambda row: abs(row['rotationDeg'] - first['rotationDeg']))
    delta = round(peak['rotationDeg'] - first['rotationDeg'], 2)
    return {
        'status': 'measured' if result['status'] == 'measured' and len(reliable) == len(rows) else 'partial',
        'direction': 'below_resolution' if abs(delta) < 1 else ('clockwise' if delta > 0 else 'counterclockwise'),
        'deltaDeg': delta,
        'start': {'time': first['time'], 'axis': first['axis']},
        'peak': {'time': peak['time'], 'axis': peak['axis']},
    }


def orientation_panel(filename, label, region):
    import cv2
    import numpy as np

    rotation = region['rotation']
    poses = [rotation.get(key) for key in ('start', 'peak')]
    if not all(pose and pose['axis'] for pose in poses):
        return None
    capture = cv2.VideoCapture(str(filename))
    cards = []
    try:
        for pose in poses:
            capture.set(cv2.CAP_PROP_POS_FRAMES, round(pose['time'] * region['fps']))
            ok, frame = capture.read()
            if not ok:
                return None
            x, y, w, h = region['roi']
            points = np.array([pose['axis']['base'], pose['axis']['tip']])
            x0, y0 = np.maximum(0, np.minimum([x, y], points.min(axis=0).astype(int) - 12))
            x1, y1 = np.minimum([frame.shape[1], frame.shape[0]],
                                np.maximum([x+w, y+h], points.max(axis=0).astype(int) + 12))
            crop = frame[y0:y1, x0:x1]
            scale = min(352 / crop.shape[1], 245 / crop.shape[0])
            view = cv2.resize(crop, (max(1, round(crop.shape[1]*scale)), max(1, round(crop.shape[0]*scale))))
            card = np.full((300, 360, 3), 24, dtype=np.uint8)
            card[30:30+view.shape[0], 4:4+view.shape[1]] = view
            base, tip = [tuple(point) for point in np.rint((points - [x0, y0])*scale + [4, 30]).astype(int)]
            cv2.line(card, base, (base[0], base[1] - round(float(np.linalg.norm(points[1]-points[0]))*scale)),
                     (255, 255, 255), 1, cv2.LINE_AA)
            cv2.arrowedLine(card, base, tip, (20, 235, 255), 3, cv2.LINE_AA, tipLength=.15)
            cv2.circle(card, base, 4, (20, 235, 255), -1)
            tilt = pose['axis']['tiltFromUpDeg']
            caption = f"{pose['time']:.3f}s | axis {tilt:+.1f} deg from up"
            cv2.putText(card, caption, (8, 290), cv2.FONT_HERSHEY_SIMPLEX, .5, (255, 255, 255), 1, cv2.LINE_AA)
            cards.append(card)
    finally:
        capture.release()
    panel = cv2.hconcat(cards)
    caption = f"{label[:36]} | {rotation['deltaDeg']:+.1f} deg | {rotation['direction']} ({rotation['status']})"
    cv2.putText(panel, caption, (8, 21), cv2.FONT_HERSHEY_SIMPLEX, .55, (20, 235, 255), 1, cv2.LINE_AA)
    return panel


def track_overlay(filename, start, regions):
    import cv2

    capture = cv2.VideoCapture(str(filename))
    try:
        capture.set(cv2.CAP_PROP_POS_MSEC, start * 1000)
        ok, frame = capture.read()
    finally:
        capture.release()
    if not ok:
        return None
    height, width = frame.shape[:2]
    scale = min(1, 720 / width)
    frame = cv2.resize(frame, (round(width * scale), round(height * scale)))
    palette = [(0, 220, 255), (125, 240, 35), (215, 115, 255), (255, 220, 100)]
    for i, (label, region) in enumerate(regions.items()):
        if not region.get('roi'):
            continue
        color = palette[i % len(palette)]
        x, y, w, h = [round(v * scale) for v in region['roi']]
        cv2.rectangle(frame, (x, y), (x + w, y + h), color, 2)
        rotation = region['rotation']
        caption = (f"{label} | {rotation['deltaDeg']:+.1f} deg {rotation['direction']}"
                   if rotation['status'] == 'measured' else f'{label} | rotation {rotation["status"]}')
        tw = cv2.getTextSize(caption, cv2.FONT_HERSHEY_SIMPLEX, .46, 1)[0][0]
        tx, ty = max(2, min(x, frame.shape[1] - tw - 5)), max(y - 5, 16)
        cv2.rectangle(frame, (tx-2, ty-14), (tx+tw+2, ty+4), (24, 24, 24), -1)
        cv2.putText(frame, caption, (tx, ty), cv2.FONT_HERSHEY_SIMPLEX, .46, color, 1, cv2.LINE_AA)
        for pair in region.get('pointPairs', []):
            origin = tuple(round(v * scale) for v in pair['start'])
            end = tuple(round(v * scale) for v in pair['end'])
            cv2.circle(frame, origin, 2, color, -1)
            if origin != end:
                cv2.arrowedLine(frame, origin, end, color, 1, cv2.LINE_AA, tipLength=.2)
    return frame

def compact_samples(result):
    rows = result.get('samples', [])
    if len(rows) <= 32:
        return result
    indices = {round(i * (len(rows) - 1) / 23) for i in range(24)}
    for key in ('medianDxPx', 'medianDyPx', 'rotationDeg'):
        valid = [i for i, row in enumerate(rows) if row.get(key) is not None]
        if valid:
            indices.add(min(valid, key=lambda i: rows[i][key]))
            indices.add(max(valid, key=lambda i: rows[i][key]))
    return {**result, 'decodedSampleCount': len(rows), 'samples': [rows[i] for i in sorted(indices)]}

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('video', type=Path)
    parser.add_argument('--start', type=float, required=True)
    parser.add_argument('--end', type=float, required=True)
    parser.add_argument('--regions', default='{}', help='JSON object of labels to pixel ROIs, each "x,y,w,h".')
    parser.add_argument('--map', type=Path)
    parser.add_argument('--tracks', type=Path)
    parser.add_argument('--pairs', help='JSON array of exact native frame pairs.')
    parser.add_argument('--pair-grid', type=Path)
    args = parser.parse_args()
    if args.pairs is not None:
        from motion_grid import build_motion_grid
        print(json.dumps({'pairGrid': build_motion_grid(args.video, json.loads(args.pairs), args.pair_grid)}))
        return
    if not 0 <= args.start < args.end:
        parser.error('Expected 0 <= start < end')
    regions = json.loads(args.regions)
    results = {}
    for label, region in regions.items():
        roi = region['roi'] if isinstance(region, dict) else region
        axis = region.get('axis') if isinstance(region, dict) else None
        result = measure_video(args.video, args.start, args.end, rectangle(roi) if roi else None, 640, axis)
        results[label] = {**compact_samples(result), 'rotation': describe_rotation(result, axis is not None)}
    has_map = bool(args.map and change_map(args.video, args.start, args.end, args.map))
    overlay = track_overlay(args.video, args.start, results) if args.tracks else None
    if overlay is not None:
        import cv2
        if has_map:
            heat = cv2.imread(str(args.map))
            if heat is not None:
                overlay = cv2.hconcat([overlay, cv2.resize(heat, (overlay.shape[1], overlay.shape[0]))])
        for label, region in results.items():
            panel = orientation_panel(args.video, label, region)
            if panel is not None:
                overlay = cv2.vconcat([overlay, cv2.resize(panel, (overlay.shape[1], round(300*overlay.shape[1]/720)))])
        cv2.imwrite(str(args.tracks), overlay)
    print(json.dumps({
        'regions': results,
        'hasChangeMap': has_map,
        'hasTrackOverlay': overlay is not None,
        'note': 'Track overlays show retained feature points and net displacement, not the full path. A change map includes changes in color, lighting and cuts. Tracks are apparent movement within one continuous shot. Rotation summary compares the initial frame with the greatest observed signed turn (positive is clockwise). With a base-to-tip axis, the panel also shows its actual screen tilt in both frames. Partial or unresolved evidence does not verify rotation. Neither angle locates a pivot. Unresolved regions do not imply that the piece was still.',
    }))


if __name__ == '__main__':
    main()
