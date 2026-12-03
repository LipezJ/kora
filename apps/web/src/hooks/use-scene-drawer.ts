import { useCallback, useState } from 'react';
import type { EditableSceneItem, SceneShotType } from '@/features/wizard/script-scene-editor';

export function useSceneDrawer() {
  const [mode, setMode] = useState<null | 'edit' | 'create'>(null);
  const [sceneIndex, setSceneIndex] = useState<number>(0);
  const [sceneId, setSceneId] = useState<string | null>(null);
  const [requiresRecording, setRequiresRecording] = useState<boolean>(true);
  const [shotType, setShotType] = useState<SceneShotType>('camera');
  const [title, setTitle] = useState('');
  const [spokenText, setSpokenText] = useState('');
  const [recordingHint, setRecordingHint] = useState('');
  const [durationSec, setDurationSec] = useState<number>(5);

  const openEdit = useCallback((scene: EditableSceneItem, index: number) => {
    setMode('edit');
    setSceneIndex(index);
    setSceneId(scene.id ?? null);
    setRequiresRecording(scene.requiresRecording ?? true);
    setShotType(scene.graphicCard ? 'card' : scene.voiceover ? 'voiceover' : 'camera');
    setTitle(scene.title);
    setSpokenText(scene.spokenText);
    setRecordingHint(scene.recordingHint);
    setDurationSec(Math.round(scene.targetDurationSec));
  }, []);

  const openCreate = useCallback((nextIndex: number) => {
    setMode('create');
    setSceneIndex(nextIndex);
    setSceneId(null);
    setRequiresRecording(true);
    setShotType('camera');
    setTitle(`Escena ${nextIndex + 1}`);
    setSpokenText('');
    setRecordingHint('');
    setDurationSec(5);
  }, []);

  const close = useCallback(() => {
    setMode(null);
    setSceneId(null);
  }, []);

  return {
    open: mode !== null,
    mode: mode ?? 'edit',
    sceneIndex,
    sceneId,
    requiresRecording,
    shotType,
    setShotType,
    title,
    spokenText,
    recordingHint,
    durationSec,
    setTitle,
    setSpokenText,
    setRecordingHint,
    setDurationSec,
    openEdit,
    openCreate,
    close,
  };
}
