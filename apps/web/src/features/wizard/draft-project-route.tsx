import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import { toast } from '@/components/ui/toaster';
import type { KoraApiClient } from '@/lib/api';
import { ApiError } from '@/lib/api-types';
import { useStudio } from '@/store/studio-context';
import { AgentLoading } from './agent-loading';

type DraftJob = NonNullable<Awaited<ReturnType<KoraApiClient['getScriptJob']>>['job']>;

interface DraftRouteProps {
  view: 'brief' | 'script' | 'scenes' | 'editor';
  children: (startDraft: () => void) => ReactNode;
}

export function DraftProjectRoute(props: DraftRouteProps) {
  const { projectId } = useParams();
  const location = useLocation();
  if (!projectId) return <Navigate to="/projects" replace />;

  return <DraftProject key={location.key} projectId={projectId} {...props} />;
}

function DraftProject({ projectId, view, children }: DraftRouteProps & { projectId: string }) {
  const { api, openProject } = useStudio();
  const navigate = useNavigate();
  const location = useLocation();
  const editor = view === 'editor';
  const fromEditor = Boolean((location.state as { fromEditor?: boolean } | null)?.fromEditor);
  const [job, setJob] = useState<DraftJob | null>();
  const [starting, setStarting] = useState(false);
  const [checkVersion, setCheckVersion] = useState(0);
  const lastDraftId = useRef('');
  const pendingKey = `kora:draft-request:${projectId}`;

  useEffect(() => {
    let disposed = false;
    let resumed = false;
    let retry: ReturnType<typeof setTimeout> | undefined;

    async function checkDraft() {
      try {
        const result = await api.getScriptJob(projectId);
        if (disposed) return;
        const draft = result.job?.mode === 'draft_edit' ? result.job : null;
        lastDraftId.current = draft?.jobId ?? '';

        if (draft?.status === 'running') {
          resumed = true;
          setJob(draft);
          setStarting(false);
          retry = setTimeout(() => void checkDraft(), 2000);
          return;
        }

        const previousJobId = sessionStorage.getItem(pendingKey);
        const submitted = draft != null && previousJobId !== null && draft.jobId !== previousJobId;
        if (draft?.status === 'done' && (resumed || submitted || (view === 'scenes' && !fromEditor))) {
          const detail = await openProject(projectId);
          if (disposed) return;
          if (!detail) {
            retry = setTimeout(() => void checkDraft(), 2000);
            return;
          }
          if (submitted) sessionStorage.removeItem(pendingKey);
          if (resumed || submitted) toast.success('Borrador generado con IA');
          if (!editor) {
            navigate(`/projects/${encodeURIComponent(projectId)}/editor`, { replace: true });
            return;
          }
        }

        if ((resumed || submitted || view === 'scenes') && draft?.status === 'interrupted') {
          toast.error('Se interrumpió la generación', 'El servidor se reinició. Puedes volver a generar el borrador.');
        } else if ((resumed || submitted || view === 'scenes') && draft?.status === 'error') {
          toast.error('No se pudo generar el borrador', draft.error);
        }
        if (previousJobId !== null) sessionStorage.removeItem(pendingKey);
        setJob(null);
        setStarting(false);
      } catch (err) {
        if (disposed) return;
        if (err instanceof ApiError && err.status === 404) {
          navigate('/projects', { replace: true });
          return;
        }
        retry = setTimeout(() => void checkDraft(), 2000);
      }
    }

    void checkDraft();
    return () => {
      disposed = true;
      clearTimeout(retry);
    };
  }, [api, editor, fromEditor, navigate, openProject, projectId, pendingKey, checkVersion, view]);

  async function startDraft() {
    setStarting(true);
    sessionStorage.setItem(pendingKey, lastDraftId.current);
    try {
      await api.generateAiDraft(projectId);
    } catch (err) {
      toast.error('No se pudo confirmar el inicio del borrador', err instanceof Error ? err.message : undefined);
    } finally {
      setCheckVersion((version) => version + 1);
    }
  }

  const close = () => navigate('/projects');
  if (starting || job?.status === 'running') {
    return (
      <div className="flex min-h-dvh flex-col bg-background">
        <AgentLoading
          variant="borrador"
          progressPct={job?.progressPct}
          stageLabel={job?.stage}
          onCancel={close}
          cancelLabel="Volver a proyectos"
        />
      </div>
    );
  }
  if (job === undefined) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-3 bg-background text-sm text-muted-foreground">
        <span role="status">Consultando el estado del borrador...</span>
        <button type="button" onClick={close} className="cursor-pointer text-foreground">Volver a proyectos</button>
      </div>
    );
  }

  return children(() => void startDraft());
}
