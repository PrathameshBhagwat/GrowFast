import heroGarmentCare from './images/hero-garment-care.jpg';
import dryCleanImg from './images/service-dry-clean.jpg';
import laundryFoldImg from './images/service-laundry-fold.jpg';
import steamCareImg from './images/service-steam-care.jpg';
import shoeCareImg from './images/service-shoe-care.jpg';
import type { ServiceImageKey } from '../config/catalogContent';

export const WEBSITE_IMAGES = {
  hero: heroGarmentCare,
  dryClean: dryCleanImg,
  laundryFold: laundryFoldImg,
  steamCare: steamCareImg,
  shoeCare: shoeCareImg,
} as const;

export const SERVICE_IMAGE_MAP: Record<ServiceImageKey, string> = {
  dryClean: dryCleanImg,
  laundryFold: laundryFoldImg,
  steamCare: steamCareImg,
  shoeCare: shoeCareImg,
};
