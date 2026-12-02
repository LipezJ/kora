import { Moon, SlidersHorizontal, Sparkles, Sun } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet';
import { Slider } from '@/components/ui/slider';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';

type Stage = 'script' | 'scenes' | 'editor';

export function App() {
  const [dark, setDark] = useState(true);
  const [stage, setStage] = useState<Stage>('editor');
  const [zoom, setZoom] = useState(112);
  const [projectTitle, setProjectTitle] = useState('Review serum vitamina C');

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
  }, [dark]);

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col gap-5 px-4 py-6 sm:px-6">
      <header className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-xs">
            <Sparkles className="size-4" />
          </div>
          <div>
            <h1 className="text-base font-semibold leading-tight">Kora Studio</h1>
            <p className="text-xs text-muted-foreground">Fase 0 · Base UI + shadcn/ui + UI SDK</p>
          </div>
        </div>
        <Button
          variant="outline"
          size="icon"
          aria-label={dark ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
          onClick={() => setDark((prev) => !prev)}
        >
          {dark ? <Sun className="size-4" /> : <Moon className="size-4" />}
        </Button>
      </header>

      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-2">
            <CardTitle>Design System & Stack listo</CardTitle>
            <Badge>Fase 0 OK</Badge>
          </div>
          <CardDescription>
            Cimientos de interfaz verificados con Base UI, shadcn/ui y comportamientos de UI SDK.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-5">
          <div className="flex flex-col gap-2">
            <span className="text-xs font-medium text-muted-foreground">
              UI SDK · SegmentedControl
            </span>
            <SegmentedControl
              value={stage}
              onValueChange={(next) => {
                if (next) setStage(next);
              }}
              className="w-full"
            >
              <SegmentedControlItem value="script">Guion</SegmentedControlItem>
              <SegmentedControlItem value="scenes">Escenas</SegmentedControlItem>
              <SegmentedControlItem value="editor">Editor</SegmentedControlItem>
            </SegmentedControl>
          </div>

          <div className="flex flex-col gap-2">
            <label htmlFor="project-title" className="text-xs font-medium text-muted-foreground">
              Base UI · Input + Slider (Punch-in zoom: {zoom}%)
            </label>
            <Input
              id="project-title"
              value={projectTitle}
              onChange={(e) => setProjectTitle(e.target.value)}
              placeholder="Nombre del proyecto..."
            />
            <Slider
              value={zoom}
              onValueChange={(val) => setZoom(Array.isArray(val) ? val[0] : val)}
              min={100}
              max={150}
              step={1}
              aria-label="Punch-in zoom"
            />
          </div>

          <Tabs defaultValue="base">
            <TabsList className="w-full">
              <TabsTrigger value="base">Base UI</TabsTrigger>
              <TabsTrigger value="sdk">UI SDK</TabsTrigger>
            </TabsList>
            <TabsContent
              value="base"
              className="rounded-lg border border-border bg-background/60 p-3 text-xs text-muted-foreground"
            >
              Primitivas accesibles para botones, inputs, tabs, sliders, dialogs y bottom sheets.
            </TabsContent>
            <TabsContent
              value="sdk"
              className="rounded-lg border border-border bg-background/60 p-3 text-xs text-muted-foreground"
            >
              Comportamientos headless listos para timeline, resize, gestos, atajos y segmented
              controls.
            </TabsContent>
          </Tabs>

          <div className="flex items-center justify-between gap-2 pt-1">
            <span className="text-xs text-muted-foreground">
              Vista activa: <strong className="text-foreground">{stage}</strong>
            </span>
            <Sheet>
              <SheetTrigger
                render={
                  <Button size="sm" variant="secondary">
                    <SlidersHorizontal className="size-3.5" />
                    Probar Bottom Sheet
                  </Button>
                }
              />
              <SheetContent side="bottom">
                <SheetTitle>Inspector móvil (Base UI Sheet)</SheetTitle>
                <SheetDescription>
                  Este cajón deslizable se usará en el editor para propiedades de clip, chat
                  agéntico y acciones rápidas en celular.
                </SheetDescription>
                <div className="rounded-xl border border-border bg-background/60 p-3 text-sm">
                  Proyecto: <strong>{projectTitle || 'Sin título'}</strong> · Zoom{' '}
                  <strong>{zoom}%</strong>
                </div>
              </SheetContent>
            </Sheet>
          </div>
        </CardContent>
      </Card>
    </main>
  );
}
