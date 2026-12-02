import { useState } from 'react';
import { BottomTabBar, type RootTab } from '@/components/layout/bottom-tab-bar';
import { BrandsView } from '@/features/brands/brands-view';
import { EditorView } from '@/features/editor/editor-view';
import { IdeasView } from '@/features/ideas/ideas-view';
import { LibraryView } from '@/features/library/library-view';
import { ProjectsHome } from '@/features/projects/projects-home';
import { RecordView } from '@/features/record/record-view';
import { BriefStep } from '@/features/wizard/brief-step';
import { ScenesStep } from '@/features/wizard/scenes-step';
import { ScriptStep } from '@/features/wizard/script-step';
import { useStudio } from '@/store/studio-context';

type Screen =
  | { kind: 'tab'; tab: RootTab }
  | { kind: 'wizard'; step: 1 | 2 | 3; title: string }
  | { kind: 'editor'; title: string };

export function App() {
  const { state, openProject, closeProject } = useStudio();
  const [screen, setScreen] = useState<Screen>({ kind: 'tab', tab: 'projects' });

  const openNewProjectWizard = () => {
    closeProject();
    setScreen({ kind: 'wizard', step: 1, title: 'Nuevo proyecto' });
  };

  const handleRootTab = (tab: RootTab) => {
    setScreen({ kind: 'tab', tab });
  };

  const handleOpenExistingProject = async (id: string) => {
    const proj = state.projects.find((p) => p.id === id);
    await openProject(id);
    const title = proj?.title ?? 'Proyecto';
    if (proj?.status === 'brief') {
      setScreen({ kind: 'wizard', step: 1, title });
    } else if (proj?.status === 'script') {
      setScreen({ kind: 'wizard', step: 2, title });
    } else if (proj?.status === 'scenes') {
      setScreen({ kind: 'wizard', step: 3, title });
    } else {
      setScreen({ kind: 'editor', title });
    }
  };

  if (screen.kind === 'wizard') {
    if (screen.step === 1) {
      return (
        <BriefStep
          onClose={() => setScreen({ kind: 'tab', tab: 'projects' })}
          onScriptReady={(title) => setScreen({ kind: 'wizard', step: 2, title })}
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
        onClose={() => setScreen({ kind: 'tab', tab: 'projects' })}
        onOpenLibrary={() => setScreen({ kind: 'tab', tab: 'library' })}
      />
    );
  }

  return (
    <div className="min-h-dvh bg-background text-foreground">
      {screen.tab === 'projects' ? (
        <ProjectsHome
          onNewProject={openNewProjectWizard}
          onOpenProject={(id) => void handleOpenExistingProject(id)}
        />
      ) : screen.tab === 'ideas' ? (
        <IdeasView onNewProject={openNewProjectWizard} />
      ) : screen.tab === 'record' ? (
        <RecordView />
      ) : screen.tab === 'library' ? (
        <LibraryView />
      ) : (
        <BrandsView onAddBrand={openNewProjectWizard} />
      )}

      <BottomTabBar active={screen.tab} onSelect={handleRootTab} />
    </div>
  );
}
