import { useEffect, useRef, useState } from 'react';
import {
  Camera,
  ChevronLeft,
  ChevronRight,
  Image as ImageIcon,
  LoaderCircle,
  Plus,
  Trash2,
  Upload,
  X
} from 'lucide-react';
import { api } from '../services/api';
import { resolveAssetUrl } from '../utils/logoUtils';

const readAndCompressImage = (file, maxDim = 1600, quality = 0.82) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Failed to read ${file.name}`));
    reader.onload = () => {
      const dataUrl = reader.result;
      if (typeof dataUrl !== 'string') return reject(new Error(`Invalid image ${file.name}`));
      // Skip resizing for GIF to preserve animation
      if (file.type === 'image/gif') {
        return resolve({ dataUrl, caption: file.name.replace(/\.[^/.]+$/, '') });
      }
      const img = new window.Image();
      img.onerror = () => resolve({ dataUrl, caption: file.name.replace(/\.[^/.]+$/, '') });
      img.onload = () => {
        const { width, height } = img;
        if (width <= maxDim && height <= maxDim && dataUrl.length < 700_000) {
          return resolve({ dataUrl, caption: file.name.replace(/\.[^/.]+$/, '') });
        }
        const scale = Math.min(1, maxDim / Math.max(width, height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(width * scale));
        canvas.height = Math.max(1, Math.round(height * scale));
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const compressed = canvas.toDataURL('image/jpeg', quality);
        resolve({ dataUrl: compressed, caption: file.name.replace(/\.[^/.]+$/, '') });
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  });

export function AssetImageLightbox({ images = [], initialIndex = 0, title = 'Asset Photos', onClose }) {
  const [index, setIndex] = useState(initialIndex);

  useEffect(() => {
    setIndex(initialIndex);
  }, [initialIndex]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose?.();
      if (e.key === 'ArrowRight' && images.length > 1) setIndex((i) => (i + 1) % images.length);
      if (e.key === 'ArrowLeft' && images.length > 1) setIndex((i) => (i - 1 + images.length) % images.length);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [images.length, onClose]);

  if (!images.length) return null;
  const current = images[index] || images[0];
  const src = resolveAssetUrl(current?.url || current?.dataUrl || current);

  return (
    <div
      className="fixed inset-0 z-[99999] bg-black/92 backdrop-blur-md flex flex-col items-center justify-center p-4"
      onClick={onClose}
    >
      <div className="w-full max-w-5xl flex items-center justify-between text-white mb-3 px-1" onClick={(e) => e.stopPropagation()}>
        <div className="min-w-0">
          <p className="text-sm font-bold truncate">{title}</p>
          <p className="text-[11px] text-white/60 truncate">
            {index + 1} / {images.length}{current?.caption ? ` · ${current.caption}` : ''}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white transition"
          title="Close (Esc)"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <div className="relative w-full max-w-5xl flex items-center justify-center flex-1 min-h-0" onClick={(e) => e.stopPropagation()}>
        {images.length > 1 && (
          <button
            type="button"
            onClick={() => setIndex((i) => (i - 1 + images.length) % images.length)}
            className="absolute left-2 z-10 p-2.5 rounded-full bg-black/60 hover:bg-black/80 text-white border border-white/20 transition"
            title="Previous"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
        )}

        {src && (
          <img
            src={src}
            alt={current?.caption || title}
            className="max-h-[75vh] max-w-full object-contain rounded-2xl shadow-2xl border border-white/10"
          />
        )}

        {images.length > 1 && (
          <button
            type="button"
            onClick={() => setIndex((i) => (i + 1) % images.length)}
            className="absolute right-2 z-10 p-2.5 rounded-full bg-black/60 hover:bg-black/80 text-white border border-white/20 transition"
            title="Next"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        )}
      </div>

      {images.length > 1 && (
        <div className="mt-3 flex items-center gap-2 overflow-x-auto max-w-full pb-1" onClick={(e) => e.stopPropagation()}>
          {images.map((img, i) => {
            const thumb = resolveAssetUrl(img?.url || img?.dataUrl || img);
            return (
              <button
                key={img?.id || i}
                type="button"
                onClick={() => setIndex(i)}
                className={`w-14 h-10 rounded-lg overflow-hidden border-2 shrink-0 transition ${i === index ? 'border-indigo-400 scale-105' : 'border-white/20 opacity-60 hover:opacity-100'}`}
              >
                {thumb && <img src={thumb} alt="" className="w-full h-full object-cover" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default function AssetImagesGallery({
  assetId,
  assetName = 'Asset',
  images = [],
  canEdit = false,
  onImagesChange
}) {
  const fileInputRef = useRef(null);
  const [uploading, setUploading] = useState(false);
  const [deletingId, setDeletingId] = useState(null);
  const [error, setError] = useState('');
  const [lightboxIdx, setLightboxIdx] = useState(null);

  const handleFilesSelected = async (fileList) => {
    const files = Array.from(fileList || []).filter((f) => f.type.startsWith('image/'));
    if (files.length === 0) {
      setError('Please select valid image files (JPG, PNG, WEBP, GIF).');
      return;
    }
    if (files.length > 20) {
      setError('You can upload up to 20 images at once.');
      return;
    }

    setError('');
    setUploading(true);
    try {
      const prepared = await Promise.all(files.map((f) => readAndCompressImage(f)));
      const res = await api.assets.uploadImages(assetId, prepared);
      if (Array.isArray(res.images)) {
        onImagesChange?.(res.images);
      }
    } catch (err) {
      setError(err.message || 'Failed to upload images.');
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleDelete = async (imageId) => {
    setError('');
    setDeletingId(imageId);
    try {
      const res = await api.assets.deleteImage(assetId, imageId);
      if (Array.isArray(res.images)) {
        onImagesChange?.(res.images);
      }
    } catch (err) {
      setError(err.message || 'Failed to delete image.');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="rounded-2xl border border-border bg-surface overflow-hidden shadow-sm">
      <div className="px-5 py-3.5 border-b border-border flex items-center justify-between flex-wrap gap-2">
        <h2 className="font-semibold text-sm flex items-center gap-2">
          <Camera className="w-4 h-4 text-cyan-400" />
          Asset Photos ({images.length})
        </h2>
        {canEdit && (
          <div className="flex items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(e) => handleFilesSelected(e.target.files)}
            />
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold transition shadow-sm disabled:opacity-50"
            >
              {uploading ? <LoaderCircle className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
              {uploading ? 'Uploading…' : 'Upload Images'}
            </button>
          </div>
        )}
      </div>

      <div className="p-4 space-y-3">
        {error && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-danger flex items-center justify-between">
            <span>{error}</span>
            <button type="button" onClick={() => setError('')}><X className="w-3.5 h-3.5" /></button>
          </div>
        )}

        {images.length > 0 ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3">
            {images.map((img, idx) => {
              const src = resolveAssetUrl(img?.url || img?.dataUrl || img);
              const imgId = img?.id || String(idx);
              return (
                <div
                  key={imgId}
                  className="group relative aspect-square rounded-xl overflow-hidden border border-border bg-surface-2 cursor-pointer"
                  onClick={() => setLightboxIdx(idx)}
                >
                  {src && (
                    <img
                      src={src}
                      alt={img?.caption || `${assetName} photo ${idx + 1}`}
                      loading="lazy"
                      className="w-full h-full object-cover group-hover:scale-105 transition duration-200"
                    />
                  )}
                  {img?.caption && (
                    <div className="absolute bottom-0 inset-x-0 bg-gradient-to-t from-black/80 via-black/40 to-transparent px-2 py-1.5">
                      <p className="text-[10px] text-white truncate">{img.caption}</p>
                    </div>
                  )}
                  {canEdit && img?.id && (
                    <button
                      type="button"
                      disabled={deletingId === img.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDelete(img.id);
                      }}
                      className="absolute top-1.5 right-1.5 p-1.5 rounded-lg bg-black/70 hover:bg-rose-600 text-white opacity-0 group-hover:opacity-100 transition disabled:opacity-50"
                      title="Delete photo"
                    >
                      {deletingId === img.id ? <LoaderCircle className="w-3 h-3 animate-spin" /> : <Trash2 className="w-3 h-3" />}
                    </button>
                  )}
                </div>
              );
            })}

            {canEdit && (
              <button
                type="button"
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
                className="aspect-square rounded-xl border-2 border-dashed border-border hover:border-cyan-500/50 bg-surface-2/40 hover:bg-cyan-500/5 flex flex-col items-center justify-center gap-1 text-text-dim hover:text-cyan-400 transition"
              >
                <Plus className="w-5 h-5" />
                <span className="text-[10px] font-semibold">Add More</span>
              </button>
            )}
          </div>
        ) : (
          <div
            onClick={() => canEdit && fileInputRef.current?.click()}
            className={`py-8 rounded-xl border-2 border-dashed border-border/80 flex flex-col items-center justify-center gap-2 text-xs text-text-dim ${canEdit ? 'cursor-pointer hover:border-cyan-500/50 hover:bg-cyan-500/5 transition' : ''}`}
          >
            <ImageIcon className="w-7 h-7 opacity-50" />
            <span>{canEdit ? 'No photos uploaded yet. Click here or "Upload Images" to add multiple photos.' : 'No photos uploaded for this asset.'}</span>
          </div>
        )}
      </div>

      {lightboxIdx !== null && (
        <AssetImageLightbox
          images={images}
          initialIndex={lightboxIdx}
          title={assetName}
          onClose={() => setLightboxIdx(null)}
        />
      )}
    </div>
  );
}
