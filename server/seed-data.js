/** Catalogue and promo code inserted the first time a database is created. */

export const DEFAULT_PRODUCT_IMAGE =
  'https://images.unsplash.com/photo-1600294037681-c80b4cb5b434?auto=format&fit=crop&w=900&q=80';

export const INITIAL_PRODUCTS = [
  {
    id: 'prod-1',
    name: 'AirPods Pro (2e génération) USB-C',
    description:
      'Réduction active du bruit 2x plus performante, Audio Spatial personnalisé, boîtier de charge MagSafe USB-C.',
    category: 'airpods',
    price: 249.0,
    discountPercent: 0,
    stock: 15,
    active: 1,
    image:
      'https://images.unsplash.com/photo-1600294037681-c80b4cb5b434?auto=format&fit=crop&w=900&q=80',
    badge: 'Best-seller',
    sku: 'ZS-AP-PRO2',
  },
  {
    id: 'prod-2',
    name: 'AirPods 4 — Réduction de Bruit',
    description:
      'Design repensé pour un maintien optimal, puce H2, Audio Spatial dynamique et boîtier compact sans fil.',
    category: 'airpods',
    price: 179.0,
    discountPercent: 0,
    stock: 20,
    active: 1,
    image:
      'https://images.unsplash.com/photo-1588423771073-b8903fbb85b5?auto=format&fit=crop&w=900&q=80',
    badge: 'Nouveau',
    sku: 'ZS-AP-4ANC',
  },
  {
    id: 'prod-3',
    name: 'AirPods Max — Noir Sidéral',
    description:
      'Casque circum-auriculaire haute fidélité, arceau en acier inoxydable, réduction de bruit pro et Audio Spatial.',
    category: 'airpods',
    price: 549.0,
    discountPercent: 10,
    stock: 5,
    active: 1,
    image:
      'https://images.unsplash.com/photo-1613040809024-b4ef7ba99bc3?auto=format&fit=crop&w=900&q=80',
    badge: 'Édition Luxe',
    sku: 'ZS-AP-MAX',
  },
  {
    id: 'prod-4',
    name: 'Bracelet Lacoste — Édition Classique',
    description:
      'Le fameux bracelet Lacoste en acier et silicone tressé avec crocodile emblématique. Fermoir sécurisé et finitions premium.',
    category: 'bracelets',
    price: 89.0,
    discountPercent: 0,
    stock: 24,
    active: 1,
    image:
      'https://images.unsplash.com/photo-1611591437281-460bfbe1220a?auto=format&fit=crop&w=900&q=80',
    badge: 'Populaire',
    sku: 'ZS-LAC-01',
  },
  {
    id: 'prod-5',
    name: 'Montre Noire — Chiffres Arabes',
    description:
      'Montre noire élégante avec cadran à chiffres arabes orientaux, verre saphir anti-rayures et bracelet acier noir mat.',
    category: 'montres',
    price: 159.0,
    discountPercent: 15,
    stock: 12,
    active: 1,
    image:
      'https://images.unsplash.com/photo-1524592094714-0f0654e20314?auto=format&fit=crop&w=900&q=80',
    badge: 'Exclusif',
    sku: 'ZS-MNT-AR1',
  },
  {
    id: 'prod-6',
    name: 'Montre Noire Acier — Chiffres Arabes Pro',
    description:
      'Boîtier 41mm noir brossé, chiffres arabes lumineux, mouvement automatique de précision et étanchéité 5 ATM.',
    category: 'montres',
    price: 219.0,
    discountPercent: 0,
    stock: 8,
    active: 1,
    image:
      'https://images.unsplash.com/photo-1522312346375-d1a52e2b99b3?auto=format&fit=crop&w=900&q=80',
    badge: 'Nouveau',
    sku: 'ZS-MNT-AR2',
  },
];

export const INITIAL_PROMO = { id: 'promo-1', code: 'ZONE10', discountPercent: 10, active: 1 };
