import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';
import { BUSINESS_TYPE_ICON, BusinessType, FEATURE_LABELS, useBusinessTypes } from '@/lib/business';

interface BusinessTypePickerProps {
  value: BusinessType | '';
  onChange: (value: BusinessType) => void;
  /** Tampilkan ringkasan modul bawaan di bawah kartu terpilih. */
  showFeatures?: boolean;
}

/**
 * Pilihan jenis usaha (F&B, Retail, Apotek / Klinik, Jasa, Lainnya).
 * Menentukan modul bawaan outlet: meja & dapur untuk F&B, produk & stok untuk
 * retail & apotek/klinik, antrian layanan untuk apotek/klinik & jasa.
 */
export function BusinessTypePicker({ value, onChange, showFeatures = true }: BusinessTypePickerProps) {
  const { data: types = [], isLoading } = useBusinessTypes();
  const selected = types.find((t) => t.key === value);

  if (isLoading) {
    return <div className="grid grid-cols-2 md:grid-cols-3 gap-3">{Array.from({ length: 5 }).map((_, i) => (
      <div key={i} className="h-24 rounded-xl bg-secondary/50 animate-pulse" />
    ))}</div>;
  }

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 md:grid-cols-3 gap-3" role="radiogroup" aria-label="Jenis usaha">
        {types.map((type) => {
          const active = type.key === value;
          return (
            <button
              key={type.key}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => onChange(type.key)}
              className={cn(
                'relative text-left rounded-xl border-2 p-3 transition-all hover:border-primary/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary',
                active ? 'border-primary bg-primary/5' : 'border-border bg-background'
              )}
            >
              {active && (
                <span className="absolute top-2 right-2 rounded-full bg-primary text-primary-foreground p-0.5">
                  <Check className="w-3 h-3" />
                </span>
              )}
              <div className="text-2xl mb-1" aria-hidden>{BUSINESS_TYPE_ICON[type.key] ?? '🏪'}</div>
              <p className="font-semibold text-sm leading-tight pr-4">{type.label}</p>
              <p className="text-xs text-muted-foreground mt-0.5 line-clamp-2">{type.description}</p>
            </button>
          );
        })}
      </div>

      {showFeatures && selected && (
        <div className="rounded-lg border border-border bg-secondary/20 p-3 text-xs">
          <p className="font-medium mb-1.5">Modul yang aktif untuk {selected.label}:</p>
          <div className="flex flex-wrap gap-1.5">
            {(Object.keys(FEATURE_LABELS) as (keyof typeof FEATURE_LABELS)[])
              .filter((key) => selected.features[key])
              .map((key) => (
                <span key={key} className="px-2 py-0.5 rounded-full bg-primary/10 text-primary font-medium">
                  {FEATURE_LABELS[key].label}
                </span>
              ))}
            {selected.features.queue && (
              <span className="px-2 py-0.5 rounded-full bg-primary/10 text-primary font-medium">Antrian</span>
            )}
          </div>
          <p className="text-muted-foreground mt-2">Kasir (POS), laporan, karyawan, inventori & modal selalu tersedia. Modul bisa diubah nanti di Profil Toko.</p>
        </div>
      )}
    </div>
  );
}
