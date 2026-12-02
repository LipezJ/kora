import type { Brand, BrandSummary } from '@kora/shared';
import { useState } from 'react';
import { BottomTabBar, type RootTab } from '@/components/layout/bottom-tab-bar';
import { BrandDetailView } from '@/features/brands/brand-detail';
import { BrandFormView } from '@/features/brands/brand-form';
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
  | { kind: 'wizard'; step: 1 | 2 | 3; title: string; initialBrandId?: string }
  | { kind: 'brand-form'; brand?: Brand; returnTo?: 'brands' | 'wizard' }
  | { kind: 'brand-detail'; brandId: string }
  | { kind: 'editor'; title: string };

export function App() {
  const { state, openProject, closeProject } = useStudio();
  const [screen, setScreen] = useState<Screen>({ kind: 'tab', tab: 'projects' });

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
      setScreen({ kind: 'wizard', step: 1, title });
    } else if (proj?.status === 'script') {
      setScreen({ kind: 'wizard', step: 2, title });
    } else if (proj?.status === 'scenes') {
      setScreen({ kind: 'wizard', step: 3, title });
    } else {
      setScreen({ kind: 'editor', title });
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
    const goToStep = (step: 1 | 2 | 3) =>
      setScreen({ kind: 'wizard', step, title: state.summary?.title ?? screen.title });

    if (screen.step === 1) {
      return (
        <BriefStep
          initialBrandId={screen.initialBrandId}
          onClose={() => setScreen({ kind: 'tab', tab: 'projects' })}
          onCreateNewBrand={() => setScreen({ kind: 'brand-form', returnTo: 'wizard' })}
          onScriptReady={(title) => setScreen({ kind: 'wizard', step: 2, title })}
          onSelectStep={goToStep}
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
        />
      );
    }
    return (
      <ScenesStep
        projectTitle={screen.title}
        onClose={() => setScreen({ kind: 'tab', tab: 'projects' })}
        onSelectStep={goToStep}
        onBuildDraft={() =>
          setScreen({ kind: 'editor', title: state.summary?.title ?? screen.title })
        }
      />
    );
  }

  if (screen.kind === 'editor') {
    return (
      <EditorView
        projectTitle={screen.title}
        onClose={() => setScreen({ kind: 'tab', tab: 'projects' })}
        onOpenLibrary={() => setScreen({ kind: 'tab', tab: 'library' })}
        onNavigateWizardStep={(step) =>
          setScreen({ kind: 'wizard', step, title: state.summary?.title ?? screen.title })
        }
      />
    );
  }

  return (
    <div className="min-h-dvh bg-background text-foreground">
      {screen.tab === 'projects' ? (
        <ProjectsHome
          onNewProject={() => openNewProjectWizard()}
          onOpenProject={(id) => void handleOpenExistingProject(id)}
        />
      ) : screen.tab === 'ideas' ? (
        <IdeasView onNewProject={() => openNewProjectWizard()} />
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

      <BottomTabBar active={screen.tab} onSelect={handleRootTab} />
    </div>
  );
}
