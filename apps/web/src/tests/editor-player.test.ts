import { describe, expect, it } from 'vitest';
import {
  evaluatePlaybackFrame,
  parseStudioDocument,
} from '../features/editor/document-parser';

describe('Editor Document Parser & Playback Frame Evaluator', () => {
  it('parses narrative clips, graphics, captions, audio, and transitions accurately', () => {
    const doc = {
      assets: {
        a1: {
          kind: 'video',
          label: 'Hook (toma)',
          locator: { remoteUrl: '/api/projects/p1/media/t1.mp4' },
          metadata: { durationSec: 4, hasAudio: true },
        },
        a2: {
          kind: 'video',
          label: 'Demo (toma)',
          locator: { remoteUrl: '/api/projects/p1/media/t2.mp4' },
          metadata: { durationSec: 6, hasAudio: true },
        },
      },
      timeline: {
        fps: 30,
        tracks: [
          {
            id: 't_main',
            role: 'primaryNarrative',
            clips: [
              {
                id: 'c1',
                kind: 'narrative',
                assetId: 'a1',
                startFrame: 0,
                durationFrames: 120,
                sourceInSec: 0,
                sourceOutSec: 4,
                enabled: true,
                properties: { framing: { zoom: 1.15, x: 2, y: -3 } },
              },
              {
                id: 'c2',
                kind: 'narrative',
                assetId: 'a2',
                startFrame: 120,
                durationFrames: 180,
                sourceInSec: 1,
                sourceOutSec: 7,
                enabled: true,
                properties: {},
              },
            ],
          },
          {
            id: 't_gfx',
            role: 'graphics',
            clips: [
              {
                id: 'g1',
                kind: 'graphic',
                startFrame: 0,
                durationFrames: 90,
                enabled: true,
                block: { text: '¿Mi piel cambió?', style: 'pop', personLayer: 'front' },
              },
            ],
          },
          {
            id: 't_cap',
            role: 'managedCaptions',
            clips: [
              {
                id: 'cap1',
                kind: 'caption',
                startFrame: 30,
                durationFrames: 60,
                enabled: true,
                block: { text: 'Te cuento sin filtro' },
              },
            ],
          },
        ],
        transitions: [{ id: 'tr1', atSec: 4, durationSec: 0.4, effect: 'dissolve' }],
      },
    };

    const parsed = parseStudioDocument(doc);
    expect(parsed.fps).toBe(30);
    expect(parsed.totalDurationSec).toBe(10);
    expect(parsed.narrativeClips).toHaveLength(2);
    expect(parsed.graphicClips).toHaveLength(1);
    expect(parsed.captionClips).toHaveLength(1);

    // At t = 1.5s: clip 1 with zoom 1.15, graphic active, caption active
    const f1 = evaluatePlaybackFrame(parsed, 1.5);
    expect(f1.narrative?.clip.id).toBe('c1');
    expect(f1.narrative?.sourceTimeSec).toBeCloseTo(1.5);
    expect(f1.narrative?.clip.zoom).toBe(1.15);
    expect(f1.graphics[0]?.text).toBe('¿Mi piel cambió?');

    // Live slots parse with empty state until filled.
    const slotParsed = parseStudioDocument({
      timeline: {
        fps: 30,
        tracks: [
          {
            id: 't_broll',
            role: 'broll',
            clips: [
              {
                id: 's1',
                kind: 'media',
                assetId: '__slot_empty',
                startFrame: 0,
                durationFrames: 90,
                sourceInSec: 0,
                sourceOutSec: 3,
                enabled: true,
                box: { x: 0.1, y: 0.2, w: 0.5, h: 0.4 },
                slot: { label: 'Foto del producto', accepts: 'image', parentClipId: 'm1' },
              },
            ],
          },
        ],
        transitions: [],
      },
    });
    expect(slotParsed.mediaOverlayClips[0]?.slot?.empty).toBe(true);
    expect(slotParsed.mediaOverlayClips[0]?.slot?.label).toBe('Foto del producto');
    expect(slotParsed.mediaOverlayClips[0]?.slot?.parentClipId).toBe('m1');

    // Curated Lottie stickers flow through for player rendering.
    expect(parseStudioDocument({
      timeline: { fps: 30, tracks: [{ id: 't', role: 'graphics', clips: [{ id: 'l1', kind: 'graphic', startFrame: 0, durationFrames: 30, enabled: true, block: { text: 'Star', lottieJson: '{"v":"5.6.5"}', libraryItemId: 'lot_star' } }] }], transitions: [] },
    }).graphicClips[0]?.lottieJson).toContain('5.6.5');

    // Library compositions flow through with their motion for full-frame preview.
    const libDoc = {
      timeline: {
        fps: 30,
        tracks: [
          {
            id: 't_gfx2',
            role: 'graphics',
            clips: [
              {
                id: 'el1',
                kind: 'graphic',
                startFrame: 0,
                durationFrames: 90,
                enabled: true,
                block: {
                  text: 'Hook',
                  html: '<div class="hk">x</div>',
                  libraryItemId: 'lib_9',
                  timelineBody: 'tl.from(".hk",{opacity:0,duration:0.3},0);',
                },
              },
            ],
          },
        ],
        transitions: [],
      },
    };
    const libParsed = parseStudioDocument(libDoc);
    expect(libParsed.graphicClips[0]?.libraryItemId).toBe('lib_9');
    expect(libParsed.graphicClips[0]?.timelineBody).toContain('.hk');
    expect(f1.caption?.text).toBe('Te cuento sin filtro');
    expect(f1.transition).toBeNull();

    // At t = 4.0s: right on the dissolve transition + clip 2 starts at sourceInSec 1.0
    const f2 = evaluatePlaybackFrame(parsed, 4.0);
    expect(f2.narrative?.clip.id).toBe('c2');
    expect(f2.narrative?.sourceTimeSec).toBeCloseTo(1.0);
    expect(f2.transition?.effect).toBe('dissolve');
    expect(f2.transition?.progress).toBeCloseTo(0.5);
  });

  it('resolves the active karaoke word from caption word timings', () => {
    const doc = {
      timeline: {
        fps: 30,
        tracks: [
          {
            id: 't_cap',
            role: 'managedCaptions',
            clips: [
              {
                id: 'cap1',
                kind: 'caption',
                startFrame: 0,
                durationFrames: 60,
                enabled: true,
                block: {
                  text: 'hola mundo hoy',
                  words: [
                    { w: 'hola', s: 0, e: 0.5 },
                    { w: 'mundo', s: 0.5, e: 1.2 },
                    { w: 'hoy', s: 1.2, e: 2.0 },
                  ],
                },
              },
            ],
          },
        ],
        transitions: [],
      },
    };
    const parsed = parseStudioDocument(doc);
    expect(parsed.captionClips[0]?.words).toHaveLength(3);
    // t=0.2 -> first word; t=0.7 -> second; t=1.9 -> third (last window).
    expect(evaluatePlaybackFrame(parsed, 0.2).caption?.activeWordIndex).toBe(0);
    expect(evaluatePlaybackFrame(parsed, 0.7).caption?.activeWordIndex).toBe(1);
    expect(evaluatePlaybackFrame(parsed, 1.9).caption?.activeWordIndex).toBe(2);
    // Outside the caption there is no active word.
    expect(evaluatePlaybackFrame(parsed, 5.0).caption).toBeNull();
  });
});
