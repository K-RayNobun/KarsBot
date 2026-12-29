import { useState } from 'react';
import { Car } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { mediaUrl } from '../../lib/api';

/** Main image + thumbnails (each thumbnail is a button). */
export default function CarGallery({ car }) {
  const { t } = useTranslation();
  const [index, setIndex] = useState(0);
  const urls = (car.media_urls || []).map(mediaUrl);
  const label = `${car.model || ''} ${car.year || ''}`.trim();

  if (!urls.length) {
    return (
      <div className="kars-gallery kars-gallery--empty" role="img" aria-label={t('car.no_photo')}>
        <Car size={100} strokeWidth={0.6} aria-hidden="true" />
      </div>
    );
  }

  const current = urls[Math.min(index, urls.length - 1)];
  return (
    <div className="kars-gallery">
      <img key={current} src={current} alt={`${label} — ${t('car.photo_n', { n: index + 1, total: urls.length })}`} className="kars-gallery-main" />
      {urls.length > 1 && (
        <div className="kars-thumbs" role="group" aria-label={t('car.photos')}>
          {urls.map((u, i) => (
            <button
              key={`${u}-${i}`}
              type="button"
              className={`kars-thumb ${i === index ? 'active' : ''}`}
              onClick={() => setIndex(i)}
              aria-label={t('car.photo_n', { n: i + 1, total: urls.length })}
              aria-pressed={i === index}
            >
              <img src={u} alt="" loading="lazy" decoding="async" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
