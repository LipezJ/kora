import { useEffect, useState } from 'react';
import { BottomTabBar, type RootTab } from '@/components/layout/bottom-tab-bar';
import { EditorView } from '@/features/editor/editor-view';
import { LibraryView } from '@/features/library/library-view';
import { ProjectsHome } from '@/features/projects/projects-home';
import { BriefStep } from '@/features/wizard/brief-step';
import { ScenesStep } from '@/features/wizard/scenes-step';
import { ScriptStep } from '@/features/wizard/script-step';
import { useStudio } from '@/store/studio-context';

type Screen =
  | { kind: 'projects' }
  | { kind: 'library' }
  | { kind: 'wizard'; step: 1 | 2 | 3; title: string }
  | { kind: 'editor'; title: string };

export function App() {
  const { api, state, openProject } = useStudio();
  const [screen, setScreen] = useState<Screen>({ kind: 'projects' });
  const [serverOnline, setServerOnline] = useState<boolean | null>(null);

  useEffect(() => {
    let mounted = true;
    const ping = async () => {
      try {
        const res = await api.health();
        if (mounted) setServerOnline(Boolean(res.ok));
      } catch {
        if (mounted) setServerOnline(false);
      }
    };
    void ping();
    const id = window.setInterval(() => void ping(), 15000);
    return () => {
      mounted = false;
      window.clearInterval(id);
    };
  }, [api]);

  const handleRootTab = (tab: RootTab) => {
    if (tab === 'projects') setScreen({ kind: 'projects' });
    else if (tab === 'library') setScreen({ kind: 'library' });
    else if (tab === 'new') setScreen({ kind: 'wizard', step: 1, title: 'Higgsfield · Showcase' });
    else if (tab === 'editor')
      setScreen({ kind: 'editor', title: state.summary?.title ?? 'Higgsfield · Showcase' });
  };

  if (screen.kind === 'wizard') {
    if (screen.step === 1) {
      return (
        <BriefStep
          onClose={() => setScreen({ kind: 'projects' })}
          onGenerateScript={(draft) =>
            setScreen({
              kind: 'wizard',
              step: 2,
              title: draft.kind === 'app' ? 'Higgsfield · Showcase' : 'Glow C · Review',
            })
          }
        />
      );
    }
    if (screen.step === 2) {
      return (
        <ScriptStep
          projectTitle={screen.title}
          onBack={() => setScreen({ kind: 'wizard', step: 1, title: screen.title })}
          onNextScenes={() => setScreen({ kind: 'wizard', step: 3, title: screen.title })}
        />
      );
    }
    return (
      <ScenesStep
        onBack={() => setScreen({ kind: 'wizard', step: 2, title: screen.title })}
        onBuildDraft={() => setScreen({ kind: 'editor', title: screen.title })}
      />
    );
  }

  if (screen.kind === 'editor') {
    return (
      <EditorView
        projectTitle={screen.title}
        onClose={() => setScreen({ kind: 'projects' })}
        onOpenLibrary={() => setScreen({ kind: 'library' })}
      />
    );
  }

  return (
    <div className="min-h-dvh bg-background text-foreground">
      {screen.kind === 'projects' ? (
        <ProjectsHome
          serverOnline={serverOnline}
          onNewProject={() =>
            setScreen({ kind: 'wizard', step: 1, title: 'Higgsfield · Showcase' })
          }
          onOpenProject={(id) => {
            void openProject(id);
            setScreen({ kind: 'editor', title: state.summary?.title ?? 'Proyecto' });
          }}
          onOpenDemoEditor={() =>
            setScreen({ kind: 'wizard', step: 1, title: 'Higgsfield · Showcase' })
          }
        />
      ) : (
        <LibraryView />
      )}

      <BottomTabBar
        active={screen.kind === 'library' ? 'library' : 'projects'}
        onSelect={handleRootTab}
      />
    </div>
  );
}
