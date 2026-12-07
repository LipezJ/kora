import { lazy, Suspense, useEffect, useState } from 'react';
import {
  Navigate,
  Outlet,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from 'react-router-dom';
import { BottomTabBar, type RootTab } from '@/components/layout/bottom-tab-bar';
import { DraftProjectRoute } from '@/features/wizard/draft-project-route';
import { NewProjectSheet } from '@/features/ideas/idea-pickers';
import { useStudio } from '@/store/studio-context';

// Route-level code splitting so each view (especially Editor + mediabunny) loads on demand
const ProjectsHome = lazy(() =>
  import('@/features/projects/projects-home').then((m) => ({ default: m.ProjectsHome })),
);
const IdeasView = lazy(() =>
  import('@/features/ideas/ideas-view').then((m) => ({ default: m.IdeasView })),
);
const RecordView = lazy(() =>
  import('@/features/record/record-view').then((m) => ({ default: m.RecordView })),
);
const LibraryView = lazy(() =>
  import('@/features/library/library-view').then((m) => ({ default: m.LibraryView })),
);
const BrandsView = lazy(() =>
  import('@/features/brands/brands-view').then((m) => ({ default: m.BrandsView })),
);
const BrandDetailView = lazy(() =>
  import('@/features/brands/brand-detail').then((m) => ({ default: m.BrandDetailView })),
);
const BrandFormView = lazy(() =>
  import('@/features/brands/brand-form').then((m) => ({ default: m.BrandFormView })),
);
const BriefStep = lazy(() =>
  import('@/features/wizard/brief-step').then((m) => ({ default: m.BriefStep })),
);
const ScriptStep = lazy(() =>
  import('@/features/wizard/script-step').then((m) => ({ default: m.ScriptStep })),
);
const ScenesStep = lazy(() =>
  import('@/features/wizard/scenes-step').then((m) => ({ default: m.ScenesStep })),
);
const EditorView = lazy(() =>
  import('@/features/editor/editor-view').then((m) => ({ default: m.EditorView })),
);

const STEP_TO_PATH: Record<1 | 2 | 3, string> = { 1: 'brief', 2: 'script', 3: 'scenes' };

function RouteFallback() {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-background text-xs text-muted-foreground">
      Cargando...
    </div>
  );
}

/** Shared hook that keeps a project route synced with StudioContext on direct URL loads / reloads. */
function useRouteProject(projectId: string | undefined) {
  const { state, openProject } = useStudio();
  const navigate = useNavigate();

  useEffect(() => {
    if (!projectId || state.activeProjectId === projectId) return;
    void openProject(projectId).then((detail) => {
      if (!detail) navigate('/projects', { replace: true });
    });
  }, [projectId, state.activeProjectId, openProject, navigate]);

  return {
    loading: Boolean(projectId && (state.activeProjectId !== projectId || state.activeProjectLoading)),
    projectId: projectId ?? state.activeProjectId ?? undefined,
    title: state.summary?.title ?? 'Proyecto',
    hasExistingDraft:
      state.summary?.status === 'editing' || state.summary?.status === 'exported',
  };
}

function RootTabsLayout({
  onOpenNewProject,
}: {
  onOpenNewProject: () => void;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const seg = location.pathname.split('/')[1] as RootTab | undefined;
  const activeTab: RootTab =
    seg === 'ideas' || seg === 'record' || seg === 'library' || seg === 'brands'
      ? seg
      : 'projects';

  return (
    <div className="min-h-dvh bg-background text-foreground">
      <Suspense fallback={<RouteFallback />}>
        <Outlet context={{ onOpenNewProject }} />
      </Suspense>
      <BottomTabBar active={activeTab} onSelect={(tab) => navigate(`/${tab}`)} />
    </div>
  );
}

function NewProjectRoute() {
  const { state, closeProject } = useStudio();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const initialBrandId = searchParams.get('brandId') ?? undefined;

  useEffect(() => {
    closeProject();
  }, [closeProject]);

  return (
    <BriefStep
      initialBrandId={initialBrandId}
      onClose={() => navigate('/projects')}
      onCreateNewBrand={() => navigate('/brands/new?returnTo=wizard')}
      onScriptReady={() => {
        const pid = state.activeProjectId;
        navigate(pid ? `/projects/${encodeURIComponent(pid)}/script` : '/projects');
      }}
      onSelectStep={(step) => {
        const pid = state.activeProjectId;
        if (pid) navigate(`/projects/${encodeURIComponent(pid)}/${STEP_TO_PATH[step]}`);
      }}
    />
  );
}

type WizardRouteProps = { step: 1 | 3; onStartDraft: () => void } | { step: 2 };

function ProjectWizardRoute(props: WizardRouteProps) {
  const { step } = props;
  const { projectId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { state, openProject } = useStudio();
  const fromEditorState = Boolean((location.state as { fromEditor?: boolean } | null)?.fromEditor);
  const { projectId: resolvedId, title, hasExistingDraft, loading } = useRouteProject(projectId);

  const returnToEditor =
    resolvedId && (fromEditorState || hasExistingDraft)
      ? () => {
          void openProject(resolvedId);
          navigate(`/projects/${encodeURIComponent(resolvedId)}/editor`);
        }
      : undefined;

  const goToStep = (nextStep: 1 | 2 | 3) => {
    const pid = resolvedId ?? state.activeProjectId;
    if (!pid) return;
    navigate(`/projects/${encodeURIComponent(pid)}/${STEP_TO_PATH[nextStep]}`, {
      state: fromEditorState || hasExistingDraft ? { fromEditor: true } : undefined,
    });
  };

  if (loading) return <RouteFallback />;

  if (step === 1) {
    return (
      <BriefStep
        onClose={() => navigate('/projects')}
        onCreateNewBrand={() => navigate('/brands/new?returnTo=wizard')}
        onScriptReady={() => goToStep(2)}
        onStartDraft={props.onStartDraft}
        onSelectStep={goToStep}
        onReturnToEditor={returnToEditor}
      />
    );
  }
  if (step === 2) {
    return (
      <ScriptStep
        projectTitle={title}
        onClose={() => navigate('/projects')}
        onSelectStep={goToStep}
        onNextScenes={() => goToStep(3)}
        onReturnToEditor={returnToEditor}
      />
    );
  }
  return (
    <ScenesStep
      projectTitle={title}
      onClose={() => navigate('/projects')}
      onSelectStep={goToStep}
      onReturnToEditor={returnToEditor}
      onBuildDraft={props.onStartDraft}
    />
  );
}

function ProjectEditorRoute() {
  const { projectId } = useParams();
  const navigate = useNavigate();
  const { projectId: resolvedId, title, loading } = useRouteProject(projectId);

  if (loading) return <RouteFallback />;

  return (
    <EditorView
      projectTitle={title}
      onClose={() => navigate('/projects')}
      onOpenLibrary={() => navigate('/library')}
      onNavigateWizardStep={(step) => {
        if (!resolvedId) return;
        navigate(`/projects/${encodeURIComponent(resolvedId)}/${STEP_TO_PATH[step]}`, {
          state: { fromEditor: true },
        });
      }}
    />
  );
}

function BrandDetailRoute({ onOpenProject }: { onOpenProject: (id: string) => void }) {
  const { brandId } = useParams();
  const navigate = useNavigate();
  const { state } = useStudio();
  const liveBrand = state.brands.find((b) => b.id === brandId);

  if (!liveBrand) {
    return (
      <BrandsView
        onAddBrand={() => navigate('/brands/new')}
        onOpenBrand={(b) => navigate(`/brands/${encodeURIComponent(b.id)}`)}
        onEditBrand={(b) => navigate(`/brands/${encodeURIComponent(b.id)}/edit`)}
      />
    );
  }

  return (
    <BrandDetailView
      brand={liveBrand}
      onBack={() => navigate('/brands')}
      onEdit={() => navigate(`/brands/${encodeURIComponent(liveBrand.id)}/edit`)}
      onNewProjectWithBrand={(id) => navigate(`/projects/new?brandId=${encodeURIComponent(id)}`)}
      onOpenProject={onOpenProject}
    />
  );
}

function BrandFormRoute() {
  const { brandId } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { state } = useStudio();
  const returnTo = searchParams.get('returnTo');
  const existingBrand = brandId ? state.brands.find((b) => b.id === brandId) : undefined;

  return (
    <BrandFormView
      initialBrand={existingBrand}
      onClose={() => navigate(returnTo === 'wizard' ? '/projects/new' : '/brands')}
      onSaved={(saved) =>
        navigate(
          returnTo === 'wizard'
            ? `/projects/new?brandId=${encodeURIComponent(saved.id)}`
            : `/brands/${encodeURIComponent(saved.id)}`,
        )
      }
    />
  );
}

export function App() {
  const { state, openProject, refreshIdeas, refreshBrands, convertIdeaToProject } = useStudio();
  const navigate = useNavigate();
  const [newProjectSheetOpen, setNewProjectSheetOpen] = useState(false);

  useEffect(() => {
    void refreshIdeas();
    void refreshBrands();
  }, [refreshIdeas, refreshBrands]);

  const handleOpenExistingProject = async (id: string) => {
    const detail = await openProject(id);
    if (!detail) return;
    const proj = detail.summary;
    const enc = encodeURIComponent(id);
    if (proj.status === 'brief') {
      navigate(`/projects/${enc}/brief`);
    } else if (proj.status === 'script') {
      navigate(`/projects/${enc}/script`);
    } else if (proj.status === 'scenes') {
      navigate(`/projects/${enc}/scenes`);
    } else {
      navigate(`/projects/${enc}/editor`);
    }
  };

  return (
    <Suspense fallback={<RouteFallback />}>
      <Routes>
        <Route element={<RootTabsLayout onOpenNewProject={() => setNewProjectSheetOpen(true)} />}>
          <Route
            path="/projects"
            element={
              <ProjectsHome
                onNewProject={() => setNewProjectSheetOpen(true)}
                onOpenProject={(id) => void handleOpenExistingProject(id)}
              />
            }
          />
          <Route
            path="/ideas"
            element={
              <IdeasView
                onProjectCreatedFromIdea={(projectId, _title, startStep) =>
                  navigate(
                    `/projects/${encodeURIComponent(projectId)}/${STEP_TO_PATH[startStep]}`,
                  )
                }
              />
            }
          />
          <Route path="/record" element={<RecordView />} />
          <Route path="/library" element={<LibraryView />} />
          <Route
            path="/brands"
            element={
              <BrandsView
                onAddBrand={() => navigate('/brands/new')}
                onOpenBrand={(b) => navigate(`/brands/${encodeURIComponent(b.id)}`)}
                onEditBrand={(b) => navigate(`/brands/${encodeURIComponent(b.id)}/edit`)}
              />
            }
          />
        </Route>

        <Route path="/brands/new" element={<BrandFormRoute />} />
        <Route
          path="/brands/:brandId"
          element={<BrandDetailRoute onOpenProject={(id) => void handleOpenExistingProject(id)} />}
        />
        <Route path="/brands/:brandId/edit" element={<BrandFormRoute />} />

        <Route path="/projects/new" element={<NewProjectRoute />} />
        <Route path="/projects/:projectId/brief" element={
          <DraftProjectRoute view="brief">{(startDraft) => <ProjectWizardRoute step={1} onStartDraft={startDraft} />}</DraftProjectRoute>
        } />
        <Route path="/projects/:projectId/script" element={
          <DraftProjectRoute view="script">{() => <ProjectWizardRoute step={2} />}</DraftProjectRoute>
        } />
        <Route path="/projects/:projectId/scenes" element={
          <DraftProjectRoute view="scenes">{(startDraft) => <ProjectWizardRoute step={3} onStartDraft={startDraft} />}</DraftProjectRoute>
        } />
        <Route path="/projects/:projectId/editor" element={
          <DraftProjectRoute view="editor">{() => <ProjectEditorRoute />}</DraftProjectRoute>
        } />

        <Route path="/" element={<Navigate to="/projects" replace />} />
        <Route path="*" element={<Navigate to="/projects" replace />} />
      </Routes>

      {/* 3-Way Nuevo Proyecto Sheet */}
      <NewProjectSheet
        open={newProjectSheetOpen}
        onOpenChange={setNewProjectSheetOpen}
        ideas={state.ideas}
        brands={state.brands}
        onStartFromScratch={() => navigate('/projects/new')}
        onUseBriefIdea={async (idea) => {
          const res = await convertIdeaToProject(idea.id);
          navigate(`/projects/${encodeURIComponent(res.projectId)}/brief`);
        }}
        onUseScriptIdea={async (idea) => {
          const res = await convertIdeaToProject(idea.id);
          navigate(`/projects/${encodeURIComponent(res.projectId)}/script`);
        }}
      />
    </Suspense>
  );
}
