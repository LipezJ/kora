import { libraryBackgroundKind, type LibraryItem } from '@kora/shared';
import { useStudio } from '@/store/studio-context';

export function LibraryBackgroundPreview({ item, controls = false }: {
  item: LibraryItem;
  controls?: boolean;
}) {
  const { api } = useStudio();
  if (!item.filePath) return null;
  const url = api.getLibraryAssetUrl(item.filePath.replace(/^library\/assets\//, ''));
  const poster = item.previewImagePath
    ? api.getLibraryAssetUrl(item.previewImagePath.replace(/^library\/assets\//, ''))
    : undefined;

  return libraryBackgroundKind(item.filePath) === 'video' ? (
    <video
      src={url}
      poster={poster}
      controls={controls}
      muted={!controls}
      playsInline
      preload="metadata"
      aria-label={item.name}
      className="h-full w-full object-contain"
    />
  ) : (
    <img src={url} alt={item.name} loading={controls ? 'eager' : 'lazy'} className="h-full w-full object-contain" />
  );
}
