import { ReactNode } from 'react';
import { Navigate } from 'react-router-dom';
import { FeatureKey, useBusiness } from '@/lib/business';

/**
 * Sembunyikan halaman yang modulnya tidak aktif untuk jenis usaha outlet ini
 * (mis. halaman Meja di apotek). Selama data toko belum termuat, halaman
 * tetap dirender agar tidak berkedip/redirect keliru.
 */
export function FeatureRoute({ features, children }: { features: FeatureKey[]; children: ReactNode }) {
  const { loaded, has } = useBusiness();
  if (loaded && !features.every((f) => has(f))) {
    return <Navigate to="/" replace />;
  }
  return <>{children}</>;
}
