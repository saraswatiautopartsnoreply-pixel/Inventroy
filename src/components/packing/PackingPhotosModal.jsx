import { useEffect, useState } from 'react';
import { Check, Plus, PackageCheck } from 'lucide-react';
import { api } from '../../services/api.js';
import { Modal } from '../Modal.jsx';

function compressPhoto(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read this photo.'));
    reader.onload = () => {
      const image = new Image(); image.onerror = () => reject(new Error('This file is not a supported image.'));
      image.onload = () => {
        const maxEdge = 1200;
        const scale = Math.min(1, maxEdge / Math.max(image.width, image.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(image.width * scale));
        canvas.height = Math.max(1, Math.round(image.height * scale));
        const context = canvas.getContext('2d');
        if (!context) return reject(new Error('This browser could not prepare the photo.'));
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        const readBlob = (blob) => {
          if (!blob) return reject(new Error('Could not compress this photo. Try another image.'));
          resolve(blob);
        };
        canvas.toBlob((webp) => {
          if (webp?.type === 'image/webp') return readBlob(webp);
          canvas.toBlob(readBlob, 'image/jpeg', 0.65);
        }, 'image/webp', 0.65);
      };
      image.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export function PackingPhotosModal({ order, user, onClose }) {
  const canManage = user?.role === 'Admin' || user?.role === 'Store Manager';
  const canUpload = user?.role === 'Packer' && ['accepted', 'packing'].includes(order.status);
  const maxPhotosPerProduct = 10;
  const [photos, setPhotos] = useState([]); const [loading, setLoading] = useState(true); const [error, setError] = useState(''); const [working, setWorking] = useState('');
  const refresh = async () => { try { const result = await api(`/orders/${encodeURIComponent(order.id)}/photos`); setPhotos(result.items); } catch (failure) { setError(failure.message); } finally { setLoading(false); } };
  useEffect(() => { refresh(); }, [order.id]);
  const upload = async (sku, file, slot) => {
    const workId = `${sku}-${slot}`; setWorking(workId); setError('');
    try { const media = file.type.startsWith('image/') ? await compressPhoto(file) : file; const result = await api(`/orders/${encodeURIComponent(order.id)}/photos`, { method: 'POST', body: media, headers: { 'Content-Type': media.type, 'X-Product-Sku': sku } }); setPhotos((old) => [result.photo, ...old]); }
    catch (failure) { setError(failure.message); }
    finally { setWorking(''); }
  };
  const keepProduct = async (photo) => { setWorking(photo.productId); setError(''); try { const result = await api(`/products/${encodeURIComponent(photo.productId)}/packing-photos/keep`, { method: 'PATCH' }); await refresh(); setError(result.kept ? `${photo.sku}: all ${result.kept} packing photo(s) kept.` : `${photo.sku}: no photos to keep.`); } catch (failure) { setError(failure.message); } finally { setWorking(''); } };
  const deletePhoto = async (photo) => { setWorking(photo.id); setError(''); try { await api(`/packing-photos/${encodeURIComponent(photo.id)}`, { method: 'DELETE' }); setPhotos((old) => old.filter((entry) => entry.id !== photo.id)); } catch (failure) { setError(failure.message); } finally { setWorking(''); } };
  return <Modal title={`Packing photos · ${order.orderNumber}`} onClose={onClose} wide><div className="packing-photo-content">
    {canUpload && <div className="photo-upload-products">{order.items.map((item) => {
      const productPhotos = photos.filter((photo) => photo.sku === item.sku);
      const slotCount = Math.max(6, Math.min(maxPhotosPerProduct, productPhotos.length));
      return <section className="photo-product-slots" key={item.sku}><header><div><strong>{item.name}</strong><small>{item.sku} · {productPhotos.length}/{maxPhotosPerProduct} media files uploaded</small></div></header><div className="photo-slot-grid">{Array.from({ length: slotCount }, (_, index) => {
        const savedPhoto = productPhotos[index]; const workId = `${item.sku}-${index}`;
        return savedPhoto
          ? <div className="photo-slot photo-slot-filled" key={`${item.sku}-${index}`}><Check size={17} /><span>Media {index + 1}</span><small>Uploaded</small></div>
          : <label className="photo-slot" key={`${item.sku}-${index}`}><input type="file" accept="image/*,video/mp4,video/webm,video/quicktime" capture="environment" disabled={Boolean(working) || productPhotos.length >= maxPhotosPerProduct} onChange={(event) => { const file = event.target.files?.[0]; if (file) upload(item.sku, file, index); event.target.value = ''; }} /><Plus size={17} /><span>{working === workId ? 'Uploading…' : `Photo or video ${index + 1}`}</span><small>{working === workId ? 'Please wait' : 'Capture or choose media'}</small></label>;
      })}</div></section>;
    })}</div>}
    {error && <p className="photo-feedback" role="status">{error}</p>}
    {loading ? <p className="photo-feedback">Loading packing media…</p> : photos.length ? <div className="packing-photo-grid">{photos.map((photo) => <article className="packing-photo-card" key={photo.id}><a href={photo.imageUrl} target="_blank" rel="noreferrer">{photo.mediaType === 'video' ? <video src={photo.imageUrl} controls preload="metadata" aria-label={`${photo.productName} packing video`} /> : <img src={photo.imageUrl} alt={`${photo.productName} packed by ${photo.packerName}`} loading="lazy" />}</a><div className="packing-photo-details"><strong>{photo.productName}</strong><small>{photo.sku} · {photo.packerName} · {photo.mediaType === 'video' ? 'Video' : 'Photo'}</small><small>{photo.keep ? 'Kept permanently' : `Auto-deletes ${new Date(photo.expiresAt).toLocaleDateString('en-IN')}`}</small>{canManage && <div className="photo-management-actions">{!photo.keep && <button className="text-button" disabled={Boolean(working)} onClick={() => keepProduct(photo)}>Keep all {photo.sku} photos</button>}<button className="text-button photo-delete" disabled={Boolean(working)} onClick={() => deletePhoto(photo)}>Delete media</button></div>}</div></article>)}</div> : <div className="photo-empty"><PackageCheck size={24} /><strong>No packing media yet</strong><span>{canUpload ? 'Use the six media slots above to capture photos or video.' : 'Media uploaded by the packer will appear here.'}</span></div>}
  </div><footer className="modal-actions photo-modal-footer"><span className="helper-text">Up to 10 photos or videos per product · media delete after 7 days unless kept. Videos up to 30 MB.</span><button className="button button-quiet" onClick={onClose}>Done</button></footer></Modal>;
}
