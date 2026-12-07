"""Annotate full frames with pairwise differences and locally coherent motion."""

import cv2
import numpy as np


def detect_regions(before, after, difference):
    points = cv2.goodFeaturesToTrack(before, 900, .008, 5, blockSize=5)
    if points is None:
        return []
    settings = dict(winSize=(17, 17), maxLevel=3)
    tracked, forward, _ = cv2.calcOpticalFlowPyrLK(before, after, points, None, **settings)
    if tracked is None:
        return []
    back, reverse, _ = cv2.calcOpticalFlowPyrLK(after, before, tracked, None, **settings)
    if back is None:
        return []
    start, end = points[:, 0], tracked[:, 0]
    travel = end - start
    speed = np.linalg.norm(travel, axis=1)
    reliable = (forward.ravel() == 1) & (reverse.ravel() == 1)
    reliable &= np.linalg.norm(back[:, 0] - start, axis=1) <= .65
    height, width = before.shape
    end_pixels = np.rint(end).astype(int)
    reliable &= (end_pixels[:, 0] >= 0) & (end_pixels[:, 0] < width)
    reliable &= (end_pixels[:, 1] >= 0) & (end_pixels[:, 1] < height)
    regions = []
    # Separate slow and fast tracks so faint nearby movements remain visible.
    for lo, hi in [(0.65, 3.0), (3.0, float('inf'))]:
        indices = np.flatnonzero(reliable & (speed >= lo) & (speed < hi))
        if len(indices) < 4:
            continue
        coords = np.rint(start[indices]).astype(int)
        mask = np.zeros_like(before)
        mask[coords[:, 1], coords[:, 0]] = 255
        mask = cv2.dilate(mask, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (23, 23)))
        _, labels = cv2.connectedComponents(mask)
        memberships = labels[coords[:, 1], coords[:, 0]]
        for label in np.unique(memberships):
            member_indices = indices[memberships == label]
            if len(member_indices) < 4:
                continue
            a, b = start[member_indices], end[member_indices]
            pose, inliers = cv2.estimateAffinePartial2D(a, b, method=cv2.RANSAC, ransacReprojThreshold=1.3)
            if pose is None or inliers is None or inliers.sum() < max(4, len(a) * .65):
                continue
            keep = inliers.ravel().astype(bool)
            a, b = a[keep], b[keep]
            center = np.median(a, axis=0)
            delta = pose[:, :2] @ center + pose[:, 2] - center
            # Reject flow in static regions that got pulled along by neighboring features.
            sample = np.rint(a).astype(int)
            if np.percentile(difference[sample[:, 1], sample[:, 0]], 75) < 3:
                continue
            angle = float(np.degrees(np.arctan2(pose[1, 0], pose[0, 0])))
            spread = np.ptp(a, axis=0)
            # Rotation needs spatial coverage, especially perpendicular to the main motion.
            rotation = round(angle, 2) if len(a) >= 8 and min(spread) >= 14 and abs(angle) >= 1 else None
            x0, y0 = np.maximum(0, np.floor(np.minimum(a.min(axis=0), b.min(axis=0)) - 7)).astype(int)
            x1, y1 = np.minimum([width - 1, height - 1],
                                np.ceil(np.maximum(a.max(axis=0), b.max(axis=0)) + 7)).astype(int)
            regions.append({
                'box': [int(x0), int(y0), int(x1), int(y1)],
                'center': center.tolist(), 'vector': delta.round(2).tolist(),
                'features': len(a), 'rotationDeg': rotation, 'small': lo < 1,
                'points': b[np.linspace(0, len(b) - 1, min(18, len(b)), dtype=int)].round(1).tolist(),
            })
    return sorted(regions, key=lambda region: (region['box'][0], region['box'][1]))


def annotate_pair(first, second, from_index, to_index, min_change=4):
    before = cv2.cvtColor(first, cv2.COLOR_BGR2GRAY)
    after = cv2.cvtColor(second, cv2.COLOR_BGR2GRAY)
    difference = cv2.absdiff(before, after)
    active = (difference > 27).mean()
    signed = after.astype(np.int16) - before.astype(np.int16)
    brightness = (signed > 12).mean() > .65 or (signed < -12).mean() > .65
    if brightness:
        status = 'possible_lighting_change'
    elif active > .45:
        status = 'possible_cut_or_scene_change'
    else:
        status = 'local'
    regions = detect_regions(before, after, difference) if status == 'local' else []
    heat = cv2.applyColorMap(np.uint8(np.clip((difference.astype(float) - min_change) * 255 / 30, 0, 255)),
                             cv2.COLORMAP_TURBO)
    alpha = np.clip((difference.astype(float) - min_change) / 26, 0, .48)[..., None]
    tile = np.uint8(second * (1 - alpha) + heat * alpha)
    h, w = tile.shape[:2]
    display_scale = min(1, 520 / max(h, w))
    tile = cv2.resize(tile, (max(1, round(w*display_scale)), max(1, round(h*display_scale))),
                      interpolation=cv2.INTER_AREA)
    for region in regions:
        x0, y0, x1, y1 = [round(value * display_scale) for value in region['box']]
        color = (115, 240, 115) if region['small'] else (240, 225, 80)
        cv2.rectangle(tile, (x0, y0), (x1, y1), (25, 25, 25), 3)
        cv2.rectangle(tile, (x0, y0), (x1, y1), color, 1)
        if region['small']:
            for point in region['points']:
                cv2.circle(tile, tuple(np.rint(np.array(point) * display_scale).astype(int)),
                           1, color, -1, cv2.LINE_AA)
        vector = np.array(region['vector']) * display_scale
        length = np.linalg.norm(vector)
        center = np.array(region['center']) * display_scale
        if length > .08:
            end = tuple(np.rint(center + vector * max(1, 14/length)).astype(int))
            cv2.arrowedLine(tile, tuple(np.rint(center).astype(int)), end, color, 2, cv2.LINE_AA, tipLength=.32)
        rotation = region['rotationDeg']
        if rotation is not None:
            # A shared origin isolates rotation from translation.
            origin = np.clip(np.rint(center + vector), [8, 8], [tile.shape[1] - 9, tile.shape[0] - 9])
            guide_length = min(52, max(28, (y1 - y0) * .55))
            base = tuple(origin.astype(int))
            for angle, axis_color, thickness in [(0, (245, 245, 245), 3),
                                                  (rotation, (25, 230, 255), 1)]:
                radians = np.radians(angle)
                direction = np.array([np.sin(radians), -np.cos(radians)])
                tip = tuple(np.rint(origin + direction * guide_length).astype(int))
                cv2.arrowedLine(tile, base, tip, axis_color, thickness, cv2.LINE_AA, tipLength=.18)
    title = f'f{from_index} to f{to_index}'
    suffix = {'possible_lighting_change': ' | light?', 'possible_cut_or_scene_change': ' | cut?',
              'local': '' if regions else ' | no reliable track'}[status]
    tile = cv2.copyMakeBorder(tile, 27, 0, 0, 0, cv2.BORDER_CONSTANT, value=(26, 26, 26))
    cv2.putText(tile, title + suffix, (8, 19), cv2.FONT_HERSHEY_SIMPLEX, .49, (245, 245, 245), 1, cv2.LINE_AA)
    return tile, {'fromFrame': from_index, 'toFrame': to_index, 'status': status, 'regions': regions}


def build_motion_grid(filename, pairs, output):
    indices = sorted({index for pair in pairs for index in pair})
    capture = cv2.VideoCapture(str(filename))
    frames = {}
    try:
        if not capture.isOpened():
            raise ValueError('Could not open video for pairwise motion.')
        for index in indices:
            if round(capture.get(cv2.CAP_PROP_POS_FRAMES)) != index:
                if not capture.set(cv2.CAP_PROP_POS_FRAMES, index):
                    raise ValueError(f'Could not seek to frame {index}.')
            ok, frame = capture.read()
            if not ok or round(capture.get(cv2.CAP_PROP_POS_FRAMES)) != index + 1:
                raise ValueError(f'Could not decode exact frame {index}.')
            h, w = frame.shape[:2]
            scale = min(1, 1280/max(w, h))
            frames[index] = cv2.resize(frame, (max(1, round(w*scale)), max(1, round(h*scale))),
                                       interpolation=cv2.INTER_AREA)
    finally:
        capture.release()
    tiles, reports = zip(*(annotate_pair(frames[a], frames[b], a, b) for a, b in pairs))
    columns = min(4, len(tiles))
    blank = np.full_like(tiles[0], 26)
    rows = [cv2.hconcat(list(tiles[i:i+columns]) + [blank] * max(0, i+columns-len(tiles)))
            for i in range(0, len(tiles), columns)]
    if not cv2.imwrite(str(output), cv2.vconcat(rows)):
        raise ValueError('Could not write motion grid.')
    h, w = frames[indices[0]].shape[:2]
    return {'width': w, 'height': h, 'pairs': reports,
            'note': 'Full-frame pairs with a shared difference scale. Green boxes mark lower-amplitude coherent tracks; cyan marks larger tracks. Heat without a box is unclassified change. Arrow lengths are enlarged for visibility; JSON boxes, points and vectors use the reported analysis resolution, before display downscaling. A box groups coherent features; it can cover part of an object or multiple adjacent objects. White is the initial vertical guide. Yellow is the same guide rotated by the measured angle around a shared drawing origin. The signed numeric angle is in rotationDeg. The guides do not locate a physical pivot. Positive rotation is clockwise. Possible cuts and lighting changes are heuristic. No reliable track does not establish stillness.'}
