import type { Brand, BrandSummary } from '@kora/shared';
import { useEffect, useState } from 'react';
import { BottomTabBar, type RootTab } from '@/components/layout/bottom-tab-bar';
import { BrandDetailView } from '@/features/brands/brand-detail';
import { BrandFormView } from '@/features/brands/brand-form';
import { BrandsView } from '@/features/brands/brands-view';
import { EditorView } from '@/features/editor/editor-view';
import { NewProjectSheet } from '@/features/ideas/idea-pickers';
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
  | {
      kind: 'wizard';
      step: 1 | 2 | 3;
      title: string;
      projectId?: string;
      initialBrandId?: string;
      fromEditor?: boolean;
    }
  | { kind: 'brand-form'; brand?: Brand; returnTo?: 'brands' | 'wizard' }
  | { kind: 'brand-detail'; brandId: string }
  | { kind: 'editor'; title: string; projectId?: string };

const STEP_TO_SLUG: Record<1 | 2 | 3, string> = { 1: 'brief', 2: 'script', 3: 'scenes' };
const SLUG_TO_STEP: Record<string, 1 | 2 | 3> = { brief: 1, script: 2, scenes: 3 };
const ROOT_TABS = new Set<RootTab>(['projects', 'ideas', 'record', 'library', 'brands']);

function parseInitialScreenFromHash(): Screen {
  const raw = window.location.hash.replace(/^#\/?/, '');
  const parts = raw.split('/').filter(Boolean);

  if (parts[0] === 'project' && parts[1]) {
    const projectId = decodeURIComponent(parts[1]);
    const section = parts[2] ?? 'editor';
    if (section === 'editor') {
      return { kind: 'editor', title: 'Proyecto', projectId };
    }
    const step = SLUG_TO_STEP[section];
    if (step) {
      return { kind: 'wizard', step, title: 'Proyecto', projectId };
    }
  }

  if (parts[0] === 'brand' && parts[1]) {
    return { kind: 'brand-detail', brandId: decodeURIComponent(parts[1]) };
  }

  if (parts[0] && ROOT_TABS.has(parts[0] as RootTab)) {
    return { kind: 'tab', tab: parts[0] as RootTab };
  }

  return { kind: 'tab', tab: 'projects' };
}

function screenToHash(screen: Screen, activeProjectId: string | null): string {
  if (screen.kind === 'tab') {
    return `#/${screen.tab}`;
  }
  if (screen.kind === 'brand-detail') {
    return `#/brand/${encodeURIComponent(screen.brandId)}`;
  }
  if (screen.kind === 'editor') {
    const pid = screen.projectId ?? activeProjectId;
    return pid ? `#/project/${encodeURIComponent(pid)}/editor` : '#/projects';
  }
  if (screen.kind === 'wizard') {
    const pid = screen.projectId ?? activeProjectId;
    return pid
      ? `#/project/${encodeURIComponent(pid)}/${STEP_TO_SLUG[screen.step]}`
      : `#/new/${STEP_TO_SLUG[screen.step]}`;
  }
  return '#/brands';
}

export function App() {
  const { state, openProject, closeProject, refreshIdeas, refreshBrands, convertIdeaToProject } =
    useStudio();
  const [screen, setScreen] = useState<Screen>(() => parseInitialScreenFromHash());
  const [newProjectSheetOpen, setNewProjectSheetOpen] = useState(false);

  useEffect(() => {
    void refreshIdeas();
    void refreshBrands();
  }, [refreshIdeas, refreshBrands]);

  // Restore active project on reload when landing directly on #/project/:id/...
  useEffect(() => {
    const targetProjectId =
      screen.kind === 'editor' || screen.kind === 'wizard' ? screen.projectId : undefined;
    if (targetProjectId && state.activeProjectId !== targetProjectId) {
      void openProject(targetProjectId).catch(() => {
        setScreen({ kind: 'tab', tab: 'projects' });
      });
    }
  }, [screen, state.activeProjectId, openProject]);

  // Sync current screen to URL hash so reloads keep exact screen and project
  useEffect(() => {
    const nextHash = screenToHash(screen, state.activeProjectId);
    if (window.location.hash !== nextHash) {
      window.history.replaceState(null, '', nextHash);
    }
  }, [screen, state.activeProjectId]);

  const openNewProjectWizard = (brandId?: string) => {
    closeProject();
    setScreen({ kind: 'wizard', step: 1, title: 'Nuevo proyecto', initialBrandId: brandId });
  };

  const handleRootTab = (tab: RootTab) => {
    setScreen({ kind: 'tab', tab });
  };

  const handleOpenExistingProject = async (id: string) => {
    const proj = state.projects.find((p) => p.id === id);
    await openProject(id);
    const title = proj?.title ?? 'Proyecto';
    if (proj?.status === 'brief') {
      setScreen({ kind: 'wizard', step: 1, title, projectId: id });
    } else if (proj?.status === 'script') {
      setScreen({ kind: 'wizard', step: 2, title, projectId: id });
    } else if (proj?.status === 'scenes') {
      setScreen({ kind: 'wizard', step: 3, title, projectId: id });
    } else {
      setScreen({ kind: 'editor', title, projectId: id });
    }
  };

  if (screen.kind === 'brand-form') {
    return (
      <BrandFormView
        initialBrand={screen.brand}
        onClose={() =>
          setScreen(
            screen.returnTo === 'wizard'
              ? { kind: 'wizard', step: 1, title: 'Nuevo proyecto' }
              : { kind: 'tab', tab: 'brands' },
          )
        }
        onSaved={(saved) =>
          setScreen(
            screen.returnTo === 'wizard'
              ? { kind: 'wizard', step: 1, title: 'Nuevo proyecto', initialBrandId: saved.id }
              : { kind: 'brand-detail', brandId: saved.id },
          )
        }
      />
    );
  }

  if (screen.kind === 'brand-detail') {
    const liveBrand: BrandSummary | undefined = state.brands.find((b) => b.id === screen.brandId);
    if (!liveBrand) {
      return (
        <BrandsView
          onAddBrand={() => setScreen({ kind: 'brand-form', returnTo: 'brands' })}
          onOpenBrand={(b) => setScreen({ kind: 'brand-detail', brandId: b.id })}
          onEditBrand={(b) => setScreen({ kind: 'brand-form', brand: b, returnTo: 'brands' })}
        />
      );
    }
    return (
      <BrandDetailView
        brand={liveBrand}
        onBack={() => setScreen({ kind: 'tab', tab: 'brands' })}
        onEdit={() => setScreen({ kind: 'brand-form', brand: liveBrand, returnTo: 'brands' })}
        onNewProjectWithBrand={(brandId) => openNewProjectWizard(brandId)}
        onOpenProject={(id) => void handleOpenExistingProject(id)}
      />
    );
  }

  if (screen.kind === 'wizard') {
    const projectId = screen.projectId ?? state.activeProjectId ?? undefined;
    const hasExistingDraft =
      Boolean(screen.fromEditor) ||
      state.summary?.status === 'editing' ||
      state.summary?.status === 'exported';

    const returnToEditor = hasExistingDraft
      ? () =>
          setScreen({
            kind: 'editor',
            title: state.summary?.title ?? screen.title,
            projectId,
          })
      : undefined;

    const goToStep = (step: 1 | 2 | 3) =>
      setScreen({
        kind: 'wizard',
        step,
        title: state.summary?.title ?? screen.title,
        projectId,
        fromEditor: screen.fromEditor,
      });

    if (screen.step === 1) {
      return (
        <BriefStep
          initialBrandId={screen.initialBrandId}
          onClose={() => setScreen({ kind: 'tab', tab: 'projects' })}
          onCreateNewBrand={() => setScreen({ kind: 'brand-form', returnTo: 'wizard' })}
          onScriptReady={(title) =>
            setScreen({
              kind: 'wizard',
              step: 2,
              title,
              projectId: state.activeProjectId ?? projectId,
            })
          }
          onSelectStep={goToStep}
          onReturnToEditor={returnToEditor}
        />
      );
    }
    if (screen.step === 2) {
      return (
        <ScriptStep
          projectTitle={screen.title}
          onClose={() => setScreen({ kind: 'tab', tab: 'projects' })}
          onSelectStep={goToStep}
          onNextScenes={() => goToStep(3)}
          onReturnToEditor={returnToEditor}
        />
      );
    }
    return (
      <ScenesStep
        projectTitle={screen.title}
        onClose={() => setScreen({ kind: 'tab', tab: 'projects' })}
        onSelectStep={goToStep}
        onReturnToEditor={returnToEditor}
        onBuildDraft={() =>
          setScreen({
            kind: 'editor',
            title: state.summary?.title ?? screen.title,
            projectId: state.activeProjectId ?? projectId,
          })
        }
      />
    );
  }

  if (screen.kind === 'editor') {
    const projectId = screen.projectId ?? state.activeProjectId ?? undefined;
    return (
      <EditorView
        projectTitle={screen.title}
        onClose={() => setScreen({ kind: 'tab', tab: 'projects' })}
        onOpenLibrary={() => setScreen({ kind: 'tab', tab: 'library' })}
        onNavigateWizardStep={(step) =>
          setScreen({
            kind: 'wizard',
            step,
            title: state.summary?.title ?? screen.title,
            projectId,
            fromEditor: true,
          })
        }
      />
    );
  }

  return (
    <div className="min-h-dvh bg-background text-foreground">
      {screen.tab === 'projects' ? (
        <ProjectsHome
          onNewProject={() => setNewProjectSheetOpen(true)}
          onOpenProject={(id) => void handleOpenExistingProject(id)}
        />
      ) : screen.tab === 'ideas' ? (
        <IdeasView
          onProjectCreatedFromIdea={(projectId, title, startStep) =>
            setScreen({ kind: 'wizard', step: startStep, title, projectId })
          }
        />
      ) : screen.tab === 'record' ? (
        <RecordView />
      ) : screen.tab === 'library' ? (
        <LibraryView />
      ) : (
        <BrandsView
          onAddBrand={() => setScreen({ kind: 'brand-form', returnTo: 'brands' })}
          onOpenBrand={(b) => setScreen({ kind: 'brand-detail', brandId: b.id })}
          onEditBrand={(b) => setScreen({ kind: 'brand-form', brand: b, returnTo: 'brands' })}
        />
      )}

      {/* 3-Way Nuevo Proyecto Sheet (Pages 49, 50, 52 exact) */}
      <NewProjectSheet
        open={newProjectSheetOpen}
        onOpenChange={setNewProjectSheetOpen}
        ideas={state.ideas}
        brands={state.brands}
        onStartFromScratch={() => openNewProjectWizard()}
        onUseBriefIdea={async (idea) => {
          const res = await convertIdeaToProject(idea.id);
          setScreen({ kind: 'wizard', step: 1, title: res.title, projectId: res.projectId });
        }}
        onUseScriptIdea={async (idea) => {
          const res = await convertIdeaToProject(idea.id);
          setScreen({ kind: 'wizard', step: 2, title: res.title, projectId: res.projectId });
        }}
      />

      <BottomTabBar active={screen.tab} onSelect={handleRootTab} />
    </div>
  );
}
