import { describe, expect, it } from 'vitest';
import {
  KORA_MCP_TOOL_NAMES,
  LibraryItemSchema,
  ManualEditorCommandSchema,
  ProjectBriefSchema,
  SCENE_LAYOUT_SPECS,
  SceneSchema,
  countReadyScenes,
  extractLibraryFacets,
  filterLibraryItems,
  getSceneReadiness,
} from '../index';

describe('@kora/shared contracts', () => {
  it('validates a Higgsfield-style app brief with delivered clips and PDF guideline', () => {
    const parsed = ProjectBriefSchema.parse({
      kind: 'app',
      text: 'Reel de 45 s para Higgsfield: mostrar 3 resultados, mi reacción honesta y cómo los hice.',
      targetDurationSec: 45,
      formatTags: ['showcase', 'review', 'tutorial'],
      attachments: [
        {
          id: 'att-1',
          kind: 'video',
          role: 'delivered_clip',
          label: 'Historia',
          filePath: 'media/historia.mp4',
          durationSec: 8,
        },
        {
          id: 'att-2',
          kind: 'pdf',
          role: 'brand_guideline',
          label: 'Higgsfield_brief.pdf',
          filePath: 'media/brief.pdf',
          extractedText: 'Mencionar link en bio.',
        },
      ],
    });
    expect(parsed.kind).toBe('app');
    expect(parsed.attachments).toHaveLength(2);
  });

  it('computes scene readiness accurately for delivered-only, talking-head, and composite layouts', () => {
    const showcase = SceneSchema.parse({
      id: 's1',
      order: 0,
      title: 'Showcase',
      targetDurationSec: 9,
      requiresRecording: false,
      layout: 'fullscreen',
      deliveredClipIds: ['att-1'],
    });
    expect(getSceneReadiness(showcase)).toBe('ready');

    const reviewMissingClip = SceneSchema.parse({
      id: 's2',
      order: 1,
      title: 'Review',
      targetDurationSec: 10,
      requiresRecording: true,
      layout: 'presenter_cutout',
      cutoutEnabled: true,
      deliveredClipIds: [],
      takes: [
        {
          id: 't1',
          assetId: 'a1',
          filePath: 'media/t1.mov',
          durationSec: 10,
          selected: true,
          transcriptStatus: 'done',
        },
      ],
    });
    expect(getSceneReadiness(reviewMissingClip)).toBe('missing_clip');

    const reviewReady = { ...reviewMissingClip, deliveredClipIds: ['att-1'] };
    expect(getSceneReadiness(reviewReady)).toBe('ready');

    expect(countReadyScenes([showcase, reviewMissingClip, reviewReady])).toEqual({
      ready: 2,
      total: 3,
    });
  });

  it('maps all 9 SceneLayoutIds cleanly to @pireel/studio-engine specs', () => {
    expect(Object.keys(SCENE_LAYOUT_SPECS)).toEqual([
      'fullscreen',
      'presenter_cutout',
      'split_screen',
      'pip_bubble',
      'text_behind',
      'reaction_top',
      'collage_2x2',
      'collage_3_stack',
      'montage_sequence',
    ]);
    expect(SCENE_LAYOUT_SPECS.collage_2x2.collageBoxes).toHaveLength(4);
    expect(SCENE_LAYOUT_SPECS.collage_3_stack.collageBoxes).toHaveLength(3);
    expect(SCENE_LAYOUT_SPECS.montage_sequence.sequentialMontage).toBe(true);
    expect(SCENE_LAYOUT_SPECS.presenter_cutout.defaultCutoutEnabled).toBe(true);
    expect(SCENE_LAYOUT_SPECS.presenter_cutout.pipLayout?.layout).toBe('presenter');
    expect(SCENE_LAYOUT_SPECS.text_behind.personFront).toBe(true);
    expect(SCENE_LAYOUT_SPECS.pip_bubble.circularMask).toBe(true);
  });

  it('filters library items by free-text query, category, brand, style, and source + extracts facets', () => {
    const items = [
      LibraryItemSchema.parse({
        id: 'lib-1',
        name: 'Pregunta directa',
        category: 'hook',
        style: 'Pop',
        brand: 'Higgsfield',
        tags: ['talking-head', 'pregunta'],
        source: 'user',
        durationSec: 2.1,
        createdAt: '2026-12-01T18:00:00.000Z',
      }),
      LibraryItemSchema.parse({
        id: 'lib-2',
        name: 'Secreto editorial',
        category: 'hook',
        style: 'Editorial',
        brand: 'Lumé',
        tags: ['serif', 'minimal'],
        source: 'ai',
        durationSec: 3.0,
        createdAt: '2026-12-01T18:05:00.000Z',
      }),
      LibraryItemSchema.parse({
        id: 'lib-3',
        name: 'Lo-fi glow',
        category: 'sound',
        tags: ['music', 'chill'],
        source: 'user',
        durationSec: 30,
        createdAt: '2026-12-01T18:10:00.000Z',
      }),
    ];

    expect(filterLibraryItems(items, { q: 'serif' })).toHaveLength(1);
    expect(filterLibraryItems(items, { category: 'hook', source: 'ai' })).toHaveLength(1);
    expect(filterLibraryItems(items, { brand: 'higgsfield' })).toHaveLength(1);
    expect(extractLibraryFacets(items)).toEqual({
      brands: ['Higgsfield', 'Lumé'],
      styles: ['Editorial', 'Pop'],
    });
  });

  it('validates manual editor commands and exposes all 24 MCP tool names', () => {
    const cmd = ManualEditorCommandSchema.parse({
      type: 'set_hook_config',
      text: 'SIN CÁMARA',
      layer: 'behind',
      styleId: 'bold',
    });
    expect(cmd.type).toBe('set_hook_config');
    expect(KORA_MCP_TOOL_NAMES).toHaveLength(32);
    expect(KORA_MCP_TOOL_NAMES).toContain('fetch_reference_media');
    expect(KORA_MCP_TOOL_NAMES).toContain('attach_brand_asset');
    expect(KORA_MCP_TOOL_NAMES).toContain('inspect_reference_video');
    expect(KORA_MCP_TOOL_NAMES).toContain('extract_frame_grid');
    expect(KORA_MCP_TOOL_NAMES).toContain('generate_visual_asset');
    expect(KORA_MCP_TOOL_NAMES).toContain('render_motion_clip');
    expect(KORA_MCP_TOOL_NAMES).toContain('inspect_reference');
    expect(KORA_MCP_TOOL_NAMES).toContain('place_library_element');
  });
});
