import { describe, expect, it } from 'vitest';
import { captionPresetLook } from '../providers/export-ffmpeg';

describe('captionPresetLook', () => {
  it('keeps legacy presets byte-identical', () => {
    expect(captionPresetLook('classic', 'white')).toEqual({
      box: 'box=1:boxcolor=black@0.8:boxborderw=18',
      border: undefined,
      upper: false,
      roundedFont: false,
      fontColor: 'white',
    });
    expect(captionPresetLook('minimal', 'white')).toEqual({
      box: '',
      border: 'borderw=2:bordercolor=black@0.8',
      upper: false,
      roundedFont: false,
      fontColor: 'white',
    });
    expect(captionPresetLook('pop_yellow', 'white')).toEqual({
      box: 'box=1:boxcolor=#FCE588:boxborderw=20',
      border: undefined,
      upper: false,
      roundedFont: true,
      fontColor: '#0B0B0E',
    });
    expect(captionPresetLook('karaoke', 'white')).toEqual({
      box: 'box=1:boxcolor=#7B4BFF:boxborderw=18',
      border: undefined,
      upper: false,
      roundedFont: true,
      fontColor: 'white',
    });
  });

  it('maps hormozi to yellow outline caps without box', () => {
    expect(captionPresetLook('hormozi', 'white')).toEqual({
      box: '',
      border: 'borderw=3:bordercolor=black',
      upper: true,
      roundedFont: true,
      fontColor: '#FFE45C',
    });
    // A custom color wins over the default yellow.
    expect(captionPresetLook('hormozi', '#FF0000').fontColor).toBe('#FF0000');
  });
});
