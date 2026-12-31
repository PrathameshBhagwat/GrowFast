export type ServiceGroupId = 'specialized' | 'laundry';

export type ServiceImageKey = 'dryClean' | 'laundryFold' | 'steamCare' | 'shoeCare';

export interface PublicServiceItem {
  id: string;
  name: string;
  group: ServiceGroupId;
  groupLabel: string;
  summary: string;
  suitableFor: string;
  careNote: string;
  imageKey: ServiceImageKey;
  whatsappDraft: string;
}

export interface ServiceGroupMeta {
  id: ServiceGroupId;
  title: string;
  subtitle: string;
  availabilityNote: string;
}

export const SERVICE_GROUPS: readonly ServiceGroupMeta[] = [
  {
    id: 'specialized',
    title: 'Specialized Garment & Footwear Care',
    subtitle:
      'Per-piece handling tailored to structured outerwear, delicate textiles, crisp cottons, and footwear.',
    availabilityNote:
      'Per-piece service availability and garment suitability are confirmed at the branch counter.',
  },
  {
    id: 'laundry',
    title: 'Everyday & Fabric-Specific Laundry',
    subtitle:
      'Dedicated wash programmes separated by wardrobe routine, whites, and knitwear needs.',
    availabilityNote:
      'Service availability may vary by branch. Please check with your chosen branch counter.',
  },
];

/**
 * Approved Super Laundry and DryClean public service catalog synchronized with canonical service records.
 * Names follow the verified catalog without invented prices or unapproved promises.
 */
export const PUBLIC_SERVICES: readonly PublicServiceItem[] = [
  {
    id: 'dry-clean',
    name: 'Dry Clean',
    group: 'specialized',
    groupLabel: 'Specialized Garment Care',
    summary:
      'Careful per-piece cleaning for structured garments, occasion wear, and delicate fabrics.',
    suitableFor: 'Suits, coats, blazers, sarees, lehengas, silk shirts, curtains, and delicates',
    careNote: 'Handled garment by garment according to fabric construction and care needs.',
    imageKey: 'dryClean',
    whatsappDraft:
      'Hello Super Laundry and DryClean, I would like to enquire about Dry Clean services.',
  },
  {
    id: 'starching',
    name: 'Starching',
    group: 'specialized',
    groupLabel: 'Specialized Garment Care',
    summary: 'Crisp body and structured finish for breathable cottons and traditional attire.',
    suitableFor: 'Cotton shirts, kurtas, sarees, dhotis, and everyday formal wear',
    careNote: 'Available for Men’s, Women’s, and Kids’ suitable cotton garments.',
    imageKey: 'steamCare',
    whatsappDraft:
      'Hello Super Laundry and DryClean, I would like to enquire about Starching services.',
  },
  {
    id: 'steam-iron',
    name: 'Steam Iron',
    group: 'specialized',
    groupLabel: 'Specialized Garment Care',
    summary:
      'Smooth steam finishing designed to restore drape and remove creases without harsh shine.',
    suitableFor: 'Office shirts, trousers, kurtis, dresses, blazers, and table linens',
    careNote:
      'Finished on garment-by-garment pressing tables for a neat, ready-to-wear presentation.',
    imageKey: 'steamCare',
    whatsappDraft:
      'Hello Super Laundry and DryClean, I would like to enquire about Steam Iron services.',
  },
  {
    id: 'shoe-cleaning',
    name: 'Shoe Cleaning',
    group: 'specialized',
    groupLabel: 'Specialized Garment Care',
    summary:
      'Focused surface and upper cleaning for everyday sneakers, formal shoes, and casual footwear.',
    suitableFor: 'Sneakers, sports shoes, canvas shoes, leather shoes, suede pairs, and sandals',
    careNote: 'Assessed pair by pair at intake based on sole and upper material.',
    imageKey: 'shoeCare',
    whatsappDraft:
      'Hello Super Laundry and DryClean, I would like to enquire about Shoe Cleaning services.',
  },
  {
    id: 'wash-and-fold',
    name: 'Wash and Fold',
    group: 'laundry',
    groupLabel: 'Laundry Services',
    summary:
      'Practical everyday wash care returned cleanly folded and organized for cupboard storage.',
    suitableFor: 'T-shirts, track pants, home wear, casual shirts, and daily family clothing',
    careNote: 'Ideal for routine weekly laundry batches sorted cleanly by load.',
    imageKey: 'laundryFold',
    whatsappDraft:
      'Hello Super Laundry and DryClean, I would like to enquire about Wash and Fold services.',
  },
  {
    id: 'wash-and-steam-iron',
    name: 'Wash and Steam Iron',
    group: 'laundry',
    groupLabel: 'Laundry Services',
    summary:
      'Complete washing paired with smooth steam pressing so everyday garments arrive ready to wear.',
    suitableFor: 'Workwear shirts, cotton trousers, kurtis, and daily formal essentials',
    careNote: 'Combines thorough wash preparation with neat steam finishing.',
    imageKey: 'steamCare',
    whatsappDraft:
      'Hello Super Laundry and DryClean, I would like to enquire about Wash and Steam Iron services.',
  },
  {
    id: 'premium-laundry',
    name: 'Premium Laundry',
    group: 'laundry',
    groupLabel: 'Laundry Services',
    summary:
      'Attentive wash care intended for favourite wardrobe staples and higher-attention pieces.',
    suitableFor: 'Fine cottons, occasion casuals, coordinated outfits, and carefully kept apparel',
    careNote: 'Handled separately from mixed everyday loads with careful inspection at intake.',
    imageKey: 'dryClean',
    whatsappDraft:
      'Hello Super Laundry and DryClean, I would like to enquire about Premium Laundry services.',
  },
  {
    id: 'laundry-for-white',
    name: 'Laundry for White',
    group: 'laundry',
    groupLabel: 'Laundry Services',
    summary: 'Dedicated wash separation for light and white textiles to help preserve brightness.',
    suitableFor: 'White dress shirts, school uniforms, white kurtas, dhotis, and crisp bed linens',
    careNote: 'Processed away from dark and colour-bleeding garments.',
    imageKey: 'laundryFold',
    whatsappDraft:
      'Hello Super Laundry and DryClean, I would like to enquire about Laundry for White services.',
  },
  {
    id: 'woolen-laundry',
    name: 'Woolen Laundry',
    group: 'laundry',
    groupLabel: 'Laundry Services',
    summary:
      'Gentle garment care planned specifically for sweaters, shawls, and cold-weather knits.',
    suitableFor: 'Sweaters, pullovers, woolen shirts, shawls, and knitted layers',
    careNote: 'Treated gently to help maintain knit shape and soft hand-feel.',
    imageKey: 'dryClean',
    whatsappDraft:
      'Hello Super Laundry and DryClean, I would like to enquire about Woolen Laundry services.',
  },
];

export const HOME_FEATURED_SERVICE_IDS: readonly string[] = [
  'dry-clean',
  'steam-iron',
  'wash-and-fold',
  'shoe-cleaning',
];
