import type { Brand, ProjectKind } from '@kora/shared';
import { Camera, Check, FileText, Link2, Loader2, Pencil, Plus, Search, Upload, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { toast } from '@/components/ui/toaster';
import { cn } from '@/lib/utils';
import { useStudio } from '@/store/studio-context';

const PASTEL_SWATCHES = ['#F8C6D4', '#FCE588', '#B8EED0', '#D8C7FF', '#BCD9FA', '#F6C8A4'];

const FONT_CATALOG = [
  { name: 'Instrument Serif', meta: 'Serif · 2 estilos', roleDefault: 'Títulos', previewClass: 'font-serif italic' },
  { name: 'Inter', meta: 'Sans · 9 estilos', roleDefault: 'Texto', previewClass: 'font-sans' },
  { name: 'Playfair Display', meta: 'Serif · 6 estilos', roleDefault: 'Títulos', previewClass: 'font-serif font-semibold' },
  { name: 'Space Grotesk', meta: 'Sans · 5 estilos', roleDefault: 'Títulos', previewClass: 'font-sans tracking-tight font-semibold' },
  { name: 'DM Serif Display', meta: 'Serif · 2 estilos', roleDefault: 'Títulos', previewClass: 'font-serif' },
  { name: 'Bricolage Grotesque', meta: 'Sans · 7 estilos', roleDefault: 'Texto', previewClass: 'font-sans font-semibold' },
];

function hsvToHex(h: number, s: number, v: number): string {
  const sn = s / 100;
  const vn = v / 100;
  const c = vn * sn;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = vn - c;
  let r = 0;
  let g = 0;
  let b = 0;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const toHex = (n: number) =>
    Math.round((n + m) * 255)
      .toString(16)
      .padStart(2, '0')
      .toUpperCase();
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function hexToHsv(hex: string): { h: number; s: number; v: number } {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return { h: 34, s: 73, v: 90 };
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === r) h = 60 * (((g - b) / d) % 6);
    else if (max === g) h = 60 * ((b - r) / d + 2);
    else h = 60 * ((r - g) / d + 4);
  }
  if (h < 0) h += 360;
  const s = max === 0 ? 0 : (d / max) * 100;
  const v = max * 100;
  return { h: Math.round(h), s: Math.round(s), v: Math.round(v) };
}

function mediaBasename(path?: string): string | null {
  if (!path) return null;
  const parts = path.split('/');
  return parts[parts.length - 1] || null;
}

export interface BrandFormViewProps {
  initialBrand?: Brand;
  onClose: () => void;
  onSaved: (brand: Brand) => void;
}

export function BrandFormView({ initialBrand, onClose, onSaved }: BrandFormViewProps) {
  const { api, createBrand, updateBrand, uploadBrandLogo, uploadBrandAsset, deleteBrandAsset } =
    useStudio();

  const isEdit = Boolean(initialBrand);
  const [brandId, setBrandId] = useState<string | null>(initialBrand?.id ?? null);
  const [name, setName] = useState(initialBrand?.name ?? '');
  const [kind, setKind] = useState<ProjectKind>(initialBrand?.kind ?? 'product');
  const [category, setCategory] = useState(initialBrand?.category ?? '');
  const [accentColor, setAccentColor] = useState(initialBrand?.accentColor ?? PASTEL_SWATCHES[0]!);
  const [logoPath, setLogoPath] = useState(initialBrand?.logoPath);
  const [colors, setColors] = useState<string[]>(initialBrand?.colors ?? []);
  const [fonts, setFonts] = useState<string[]>(initialBrand?.fonts ?? []);
  const [notes, setNotes] = useState(initialBrand?.notes ?? '');
  const [assets, setAssets] = useState(initialBrand?.assets ?? []);
  const [saving, setSaving] = useState(false);

  // Color Picker Sheet (Page 31)
  const [colorSheetOpen, setColorSheetOpen] = useState(false);
  const [editingColorIdx, setEditingColorIdx] = useState<number | null>(null);
  const [hue, setHue] = useState(34);
  const [sat, setSat] = useState(73);
  const [val, setVal] = useState(90);
  const [hexInput, setHexInput] = useState('E59A3C');

  // Fonts Sheet (Page 32)
  const [fontSheetOpen, setFontSheetOpen] = useState(false);
  const [fontQuery, setFontQuery] = useState('');

  // Asset upload sheet
  const [assetSheetOpen, setAssetSheetOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState('');
  const [linkLabel, setLinkLabel] = useState('');
  const [uploadingAsset, setUploadingAsset] = useState(false);

  const logoInputRef = useRef<HTMLInputElement | null>(null);
  const assetInputRef = useRef<HTMLInputElement | null>(null);

  const currentHex = `#${hexInput.replace(/[^0-9a-fA-F]/g, '').slice(0, 6).padEnd(6, '0')}`;

  const openColorSheet = (idx: number | null) => {
    setEditingColorIdx(idx);
    const seed = idx !== null && colors[idx] ? colors[idx] : '#E59A3C';
    const hsv = hexToHsv(seed);
    setHue(hsv.h);
    setSat(hsv.s);
    setVal(hsv.v);
    setHexInput(seed.replace('#', '').toUpperCase());
    setColorSheetOpen(true);
  };

  const updateFromHsv = (nh: number, ns: number, nv: number) => {
    setHue(nh);
    setSat(ns);
    setVal(nv);
    setHexInput(hsvToHex(nh, ns, nv).replace('#', ''));
  };

  const handleConfirmColor = () => {
    const normalized = `#${hexInput.replace(/[^0-9a-fA-F]/g, '').slice(0, 6).toUpperCase()}`;
    if (normalized.length !== 7) return;
    if (editingColorIdx !== null) {
      setColors((prev) => prev.map((c, i) => (i === editingColorIdx ? normalized : c)));
    } else if (!colors.includes(normalized) && colors.length < 8) {
      setColors((prev) => [...prev, normalized]);
    }
    setColorSheetOpen(false);
  };

  const handleDeleteColor = () => {
    if (editingColorIdx !== null) {
      setColors((prev) => prev.filter((_, i) => i !== editingColorIdx));
    }
    setColorSheetOpen(false);
  };

  const toggleFont = (fontName: string) => {
    setFonts((prev) => {
      if (prev.includes(fontName)) return prev.filter((f) => f !== fontName);
      if (prev.length >= 3) {
        toast.info('Máximo 3 fuentes por marca');
        return prev;
      }
      return [...prev, fontName];
    });
  };

  const ensurePersistedBrand = async (): Promise<string> => {
    if (brandId) return brandId;
    const created = await createBrand({
      name: name.trim() || 'Nueva marca',
      kind,
      category: category.trim() || undefined,
      accentColor,
      colors,
      fonts,
      notes: notes.trim(),
    });
    setBrandId(created.id);
    return created.id;
  };

  const handleLogoFile = async (file?: File) => {
    if (!file) return;
    try {
      const id = await ensurePersistedBrand();
      const updated = await uploadBrandLogo(id, file);
      setLogoPath(updated.logoPath);
      toast.success('Logo actualizado');
    } catch (err) {
      toast.error('No se pudo subir el logo', err instanceof Error ? err.message : undefined);
    }
  };

  const handleAssetFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setAssetSheetOpen(false);
    setUploadingAsset(true);
    try {
      const id = await ensurePersistedBrand();
      let latest = assets;
      for (const file of Array.from(files)) {
        const updated = await uploadBrandAsset(id, file);
        latest = updated.assets;
      }
      setAssets(latest);
      toast.success('Clips añadidos a la marca');
    } catch (err) {
      toast.error('No se pudo subir', err instanceof Error ? err.message : undefined);
    } finally {
      setUploadingAsset(false);
      if (assetInputRef.current) assetInputRef.current.value = '';
    }
  };

  const handleAddLinkAsset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!linkUrl.trim()) return;
    setUploadingAsset(true);
    try {
      const id = await ensurePersistedBrand();
      const normalized = /^https?:\/\//i.test(linkUrl.trim())
        ? linkUrl.trim()
        : `https://${linkUrl.trim()}`;
      const res = await api.addBrandLinkAsset(id, {
        url: normalized,
        label: linkLabel.trim() || 'Reel ref.',
      });
      setAssets(res.brand.assets);
      setLinkUrl('');
      setLinkLabel('');
      setAssetSheetOpen(false);
    } catch (err) {
      toast.error('Link inválido', err instanceof Error ? err.message : undefined);
    } finally {
      setUploadingAsset(false);
    }
  };

  const handleRemoveAsset = async (assetId: string) => {
    if (!brandId) return;
    await deleteBrandAsset(brandId, assetId);
    setAssets((prev) => prev.filter((a) => a.id !== assetId));
  };

  const handleSubmit = async () => {
    if (!name.trim()) return;
    setSaving(true);
    try {
      const payload = {
        name: name.trim(),
        kind,
        category: category.trim() || undefined,
        accentColor,
        colors,
        fonts,
        notes: notes.trim(),
      };
      const saved = brandId
        ? await updateBrand(brandId, payload)
        : await createBrand(payload);
      toast.success(isEdit ? 'Cambios guardados' : 'Marca creada');
      onSaved(saved);
    } catch (err) {
      toast.error('No se pudo guardar la marca', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const logoFilename = mediaBasename(logoPath);
  const logoUrl = logoFilename ? api.getBrandAssetUrl(logoFilename) : null;
  const initialLetter = (name.trim()[0] ?? '').toUpperCase();

  return (
    <div className="flex min-h-dvh flex-col bg-background">
      {/* Header (Pages 28 & 29) */}
      <header className="sticky top-0 z-30 flex h-13 w-full items-center justify-between bg-background/94 px-4 pt-[env(safe-area-inset-top,0px)] backdrop-blur-md sm:px-6">
        <button
          type="button"
          onClick={onClose}
          aria-label="Cerrar"
          className="inline-flex h-9 w-9 items-center justify-center rounded-full text-foreground active:scale-[0.94] cursor-pointer"
        >
          <X className="size-5" />
        </button>
        <h1 className="text-[15px] font-semibold tracking-tight">
          {isEdit ? 'Editar marca' : 'Nueva marca'}
        </h1>
        <span className="w-9" />
      </header>

      <input
        ref={logoInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => void handleLogoFile(e.target.files?.[0])}
      />
      <input
        ref={assetInputRef}
        type="file"
        multiple
        accept="video/*,image/*,application/pdf"
        className="hidden"
        onChange={(e) => void handleAssetFiles(e.target.files)}
      />

      <main className="flex w-full flex-1 flex-col gap-5 px-4 pb-10 pt-3 sm:px-6">
        {/* Logo / Pastel Initial Picker */}
        <section className="flex flex-col items-center gap-3">
          <button
            type="button"
            onClick={() => logoInputRef.current?.click()}
            className="relative flex h-22 w-22 items-center justify-center rounded-[24px] border border-border transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.96] cursor-pointer"
            style={{ backgroundColor: logoUrl ? undefined : initialLetter ? accentColor : 'var(--card)' }}
          >
            {logoUrl ? (
              <img src={logoUrl} alt={name} className="h-full w-full rounded-[24px] object-cover" />
            ) : initialLetter ? (
              <span className="text-[32px] font-bold text-[#151214]">{initialLetter}</span>
            ) : (
              <Camera className="size-7 text-muted-foreground" />
            )}
            <span className="absolute -bottom-1 -right-1 flex h-7 w-7 items-center justify-center rounded-full border-2 border-background bg-primary text-primary-foreground">
              {isEdit || logoUrl ? <Pencil className="size-3.5" /> : <Plus className="size-4" />}
            </span>
          </button>

          <span className="text-xs text-muted-foreground">o usa la inicial en un color</span>

          <div className="flex items-center gap-2.5">
            {PASTEL_SWATCHES.map((swatch) => {
              const active = accentColor === swatch && !logoUrl;
              return (
                <button
                  key={swatch}
                  type="button"
                  aria-label={`Color ${swatch}`}
                  onClick={() => {
                    setLogoPath(undefined);
                    setAccentColor(swatch);
                  }}
                  className={cn(
                    'h-7 w-7 rounded-full transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.9] cursor-pointer',
                    active && 'ring-2 ring-foreground ring-offset-2 ring-offset-background',
                  )}
                  style={{ backgroundColor: swatch }}
                />
              );
            })}
          </div>
        </section>

        {/* Name */}
        <div className="rounded-2xl border border-border bg-card px-4 py-3">
          <label className="block text-[11px] font-medium text-muted-foreground">
            Nombre de la marca
          </label>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="ej. Lumé"
            className="mt-1 w-full bg-transparent font-medium text-foreground placeholder:text-muted-foreground/60 focus:outline-none"
          />
        </div>

        {/* Kind + Category */}
        <section className="flex flex-col gap-2.5">
          <span className="text-xs font-medium text-muted-foreground">Tipo</span>
          <SegmentedControl
            value={kind}
            onValueChange={(next) => {
              if (next) setKind(next);
            }}
            className="w-full"
          >
            <SegmentedControlItem value="product">Producto</SegmentedControlItem>
            <SegmentedControlItem value="app">App</SegmentedControlItem>
            <SegmentedControlItem value="other">Otro</SegmentedControlItem>
          </SegmentedControl>

          <div className="rounded-2xl border border-border bg-card px-4 py-3">
            <label className="block text-[11px] font-medium text-muted-foreground">
              Categoría (opcional)
            </label>
            <input
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              placeholder="ej. skincare, herramienta"
              className="mt-1 w-full bg-transparent text-foreground placeholder:text-muted-foreground/60 focus:outline-none"
            />
          </div>
        </section>

        {/* Palette (Pages 28 & 29) */}
        <section className="flex flex-col gap-2.5">
          <span className="text-xs font-medium text-muted-foreground">Paleta</span>
          <div className="no-scrollbar flex items-start gap-3 overflow-x-auto pb-1">
            {colors.map((hex, idx) => (
              <button
                key={`${hex}-${idx}`}
                type="button"
                onClick={() => openColorSheet(idx)}
                className="flex shrink-0 flex-col items-center gap-1.5 transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.94] cursor-pointer"
              >
                <span
                  className="h-11 w-11 rounded-full border border-border"
                  style={{ backgroundColor: hex }}
                />
                <span className="font-mono text-[10px] text-muted-foreground">
                  {hex.replace('#', '')}
                </span>
              </button>
            ))}

            <button
              type="button"
              onClick={() => openColorSheet(null)}
              className="flex shrink-0 flex-col items-center gap-1.5 transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.94] cursor-pointer"
            >
              <span className="flex h-11 w-11 items-center justify-center rounded-full border border-border bg-card text-foreground">
                <Plus className="size-4.5" />
              </span>
              <span className="text-[10px] text-muted-foreground">Añadir</span>
            </button>
          </div>
        </section>

        {/* Typography (Pages 28 & 29) */}
        <section className="flex flex-col gap-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">Tipografías</span>
            <span className="text-xs text-muted-foreground">Hasta 3</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {fonts.map((font) => (
              <span
                key={font}
                className="inline-flex h-10 items-center gap-2 rounded-full border border-border bg-card px-3.5 text-xs font-medium text-foreground"
              >
                <span className="font-serif italic text-muted-foreground">Aa</span>
                <span>{font}</span>
                <button
                  type="button"
                  aria-label={`Quitar ${font}`}
                  onClick={() => toggleFont(font)}
                  className="text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  <X className="size-3.5" />
                </button>
              </span>
            ))}

            {fonts.length < 3 ? (
              <button
                type="button"
                onClick={() => setFontSheetOpen(true)}
                className="inline-flex h-10 items-center gap-1.5 rounded-full border border-border bg-card px-4 text-xs font-semibold text-foreground transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.96] cursor-pointer"
              >
                <Plus className="size-3.5" />
                {fonts.length === 0 ? 'Añadir fuente' : 'Fuente'}
              </button>
            ) : null}
          </div>
        </section>

        {/* Notes & Guidelines */}
        <section className="flex flex-col gap-2">
          <span className="text-xs font-medium text-muted-foreground">Notas y guías</span>
          <textarea
            rows={4}
            value={notes}
            onChange={(e) => setNotes(e.target.value.slice(0, 2000))}
            placeholder="Tono de voz, códigos de descuento, qué mencionar siempre..."
            className="w-full resize-none rounded-2xl border border-border bg-card p-4 leading-relaxed text-foreground placeholder:text-muted-foreground/60 focus:outline-none"
          />
        </section>

        {/* Clips & References */}
        <section className="flex flex-col gap-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted-foreground">Clips y referencias</span>
            {assets.length > 0 ? (
              <span className="text-xs text-muted-foreground">{assets.length} elementos</span>
            ) : null}
          </div>

          <div className="no-scrollbar flex items-center gap-2.5 overflow-x-auto pb-1">
            {assets.map((item) => {
              const thumb = mediaBasename(item.thumbnailPath);
              const thumbUrl = thumb ? api.getBrandAssetUrl(thumb) : null;
              return (
                <div
                  key={item.id}
                  className="relative flex h-26 w-19 shrink-0 flex-col items-center justify-center overflow-hidden rounded-2xl border border-border bg-card p-2 text-center"
                >
                  {thumbUrl ? (
                    <img src={thumbUrl} alt={item.label} className="absolute inset-0 h-full w-full object-cover" />
                  ) : item.kind === 'pdf' ? (
                    <FileText className="size-4 text-muted-foreground" />
                  ) : (
                    <Link2 className="size-4 text-muted-foreground" />
                  )}
                  {!thumbUrl ? (
                    <span className="mt-1 line-clamp-2 text-[10px] text-muted-foreground">
                      {item.label}
                    </span>
                  ) : null}
                  <button
                    type="button"
                    aria-label={`Eliminar ${item.label}`}
                    onClick={() => void handleRemoveAsset(item.id)}
                    className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-black/70 text-white cursor-pointer"
                  >
                    <X className="size-3" />
                  </button>
                </div>
              );
            })}

            <button
              type="button"
              disabled={uploadingAsset}
              onClick={() => setAssetSheetOpen(true)}
              className="flex h-26 w-19 shrink-0 flex-col items-center justify-center gap-1 rounded-2xl border border-border bg-card text-muted-foreground active:scale-[0.96] cursor-pointer"
            >
              {uploadingAsset ? (
                <Loader2 className="size-4 animate-spin text-foreground" />
              ) : (
                <Plus className="size-5 text-foreground" />
              )}
              <span className="text-[11px] font-medium">Añadir</span>
            </button>

            {assets.length === 0 ? (
              <p className="max-w-[200px] text-xs leading-snug text-muted-foreground">
                Videos, imágenes, PDFs o links que la marca te entregó.
              </p>
            ) : null}
          </div>
        </section>

        <div className="pt-2">
          <Button size="cta" disabled={!name.trim() || saving} onClick={() => void handleSubmit()}>
            {saving ? (
              <>
                <Loader2 className="size-4 animate-spin" />
                Guardando...
              </>
            ) : isEdit ? (
              'Guardar cambios'
            ) : (
              'Crear marca'
            )}
          </Button>
        </div>
      </main>

      {/* Sheet: Color de marca (Page 31 exact) */}
      <Sheet open={colorSheetOpen} onOpenChange={setColorSheetOpen}>
        <SheetContent side="bottom">
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => setColorSheetOpen(false)}
              className="px-1 text-sm text-muted-foreground cursor-pointer"
            >
              ✕
            </button>
            <SheetTitle>Color de marca</SheetTitle>
            <button
              type="button"
              onClick={handleConfirmColor}
              className="px-1 text-sm font-semibold text-foreground cursor-pointer"
            >
              ✓
            </button>
          </div>

          <div className="flex items-center gap-3">
            <div
              className="h-14 w-14 shrink-0 rounded-2xl border border-border"
              style={{ backgroundColor: currentHex }}
            />
            <div className="flex flex-1 flex-col rounded-2xl border border-border bg-background px-3.5 py-2">
              <span className="text-[10px] text-muted-foreground">Hex</span>
              <div className="flex items-center gap-1 font-mono text-base font-bold">
                <span className="text-muted-foreground">#</span>
                <input
                  value={hexInput}
                  onChange={(e) => {
                    const clean = e.target.value.replace(/[^0-9a-fA-F]/g, '').slice(0, 6).toUpperCase();
                    setHexInput(clean);
                    if (clean.length === 6) {
                      const next = hexToHsv(`#${clean}`);
                      setHue(next.h);
                      setSat(next.s);
                      setVal(next.v);
                    }
                  }}
                  className="w-full bg-transparent uppercase focus:outline-none"
                />
              </div>
            </div>
          </div>

          <div className="flex flex-col gap-3">
            <label className="flex flex-col gap-1.5">
              <div className="flex justify-between text-xs text-muted-foreground">
                <span>Tono</span>
                <span className="tabular-nums">{hue}°</span>
              </div>
              <input
                type="range"
                min={0}
                max={360}
                value={hue}
                onChange={(e) => updateFromHsv(Number(e.target.value), sat, val)}
                className="h-2 w-full appearance-none rounded-full cursor-pointer"
                style={{
                  background:
                    'linear-gradient(to right, #ff3b30, #ffcc00, #34c759, #00c7be, #007aff, #af52de, #ff2d55, #ff3b30)',
                }}
              />
            </label>

            <label className="flex flex-col gap-1.5">
              <div className="flex justify-between text-xs text-muted-foreground">
                <span>Saturación</span>
                <span className="tabular-nums">{sat} %</span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                value={sat}
                onChange={(e) => updateFromHsv(hue, Number(e.target.value), val)}
                className="h-2 w-full appearance-none rounded-full bg-secondary accent-primary cursor-pointer"
              />
            </label>

            <label className="flex flex-col gap-1.5">
              <div className="flex justify-between text-xs text-muted-foreground">
                <span>Brillo</span>
                <span className="tabular-nums">{val} %</span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                value={val}
                onChange={(e) => updateFromHsv(hue, sat, Number(e.target.value))}
                className="h-2 w-full appearance-none rounded-full bg-secondary accent-primary cursor-pointer"
              />
            </label>
          </div>

          {editingColorIdx !== null ? (
            <button
              type="button"
              onClick={handleDeleteColor}
              className="w-fit text-sm font-semibold text-destructive cursor-pointer"
            >
              Eliminar color
            </button>
          ) : null}
        </SheetContent>
      </Sheet>

      {/* Sheet: Tipografías (Page 32 exact) */}
      <Sheet open={fontSheetOpen} onOpenChange={setFontSheetOpen}>
        <SheetContent side="bottom">
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => setFontSheetOpen(false)}
              className="px-1 text-sm text-muted-foreground cursor-pointer"
            >
              ✕
            </button>
            <div className="text-center">
              <SheetTitle>Tipografías</SheetTitle>
              <div className="text-[11px] text-muted-foreground">{fonts.length} de 3 elegidas</div>
            </div>
            <button
              type="button"
              onClick={() => setFontSheetOpen(false)}
              className="px-1 text-sm font-semibold text-foreground cursor-pointer"
            >
              ✓
            </button>
          </div>

          <div className="flex h-10 items-center gap-2 rounded-2xl border border-border bg-background px-3.5">
            <Search className="size-4 text-muted-foreground" />
            <input
              value={fontQuery}
              onChange={(e) => setFontQuery(e.target.value)}
              placeholder="Buscar fuente"
              className="w-full bg-transparent text-foreground placeholder:text-muted-foreground focus:outline-none"
            />
          </div>

          <div className="flex flex-col divide-y divide-border">
            {FONT_CATALOG.filter((f) =>
              f.name.toLowerCase().includes(fontQuery.trim().toLowerCase()),
            ).map((font) => {
              const selected = fonts.includes(font.name);
              return (
                <button
                  key={font.name}
                  type="button"
                  onClick={() => toggleFont(font.name)}
                  className="flex items-center justify-between gap-3 py-3 text-left cursor-pointer"
                >
                  <div className="flex items-center gap-3">
                    <span
                      className={cn(
                        'flex h-6 w-6 items-center justify-center rounded-full border transition-colors',
                        selected
                          ? 'border-primary bg-primary text-primary-foreground'
                          : 'border-muted-foreground/40',
                      )}
                    >
                      {selected ? <Check className="size-3.5" strokeWidth={2.75} /> : null}
                    </span>
                    <div>
                      <div className={cn('text-base leading-tight', font.previewClass)}>
                        {font.name}
                      </div>
                      <div className="text-[11px] text-muted-foreground">{font.meta}</div>
                    </div>
                  </div>
                  {selected ? (
                    <span className="rounded-full bg-secondary px-3 py-1 text-xs font-medium text-foreground">
                      {font.roleDefault}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </SheetContent>
      </Sheet>

      {/* Sheet: Add Brand Asset (no X, swipe down to dismiss) */}
      <Sheet open={assetSheetOpen} onOpenChange={setAssetSheetOpen}>
        <SheetContent side="bottom">
          <SheetTitle className="text-center">Añadir clip o guía</SheetTitle>

          <Button size="cta" onClick={() => assetInputRef.current?.click()}>
            <Upload className="size-4" />
            Subir video, imagen o PDF
          </Button>

          <form onSubmit={(e) => void handleAddLinkAsset(e)} className="flex flex-col gap-2.5">
            <input
              type="url"
              value={linkUrl}
              onChange={(e) => setLinkUrl(e.target.value)}
              placeholder="https://instagram.com/reel/..."
              className="h-11 rounded-2xl border border-border bg-background px-3.5 text-foreground placeholder:text-muted-foreground focus:outline-none"
            />
            <input
              type="text"
              value={linkLabel}
              onChange={(e) => setLinkLabel(e.target.value)}
              placeholder="Nombre (ej. Reel de referencia)"
              className="h-11 rounded-2xl border border-border bg-background px-3.5 text-foreground placeholder:text-muted-foreground focus:outline-none"
            />
            <Button type="submit" variant="secondary" disabled={!linkUrl.trim() || uploadingAsset}>
              <Link2 className="size-4" />
              Guardar link
            </Button>
          </form>
        </SheetContent>
      </Sheet>
    </div>
  );
}
