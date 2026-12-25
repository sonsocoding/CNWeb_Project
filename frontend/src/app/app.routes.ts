import { Routes } from '@angular/router';

export const routes: Routes = [
  {
    path: '',
    loadComponent: () =>
      import('./features/layout/user-layout.component').then((m) => m.UserLayoutComponent),
    children: [
      {
        path: '',
        loadComponent: () =>
          import('./features/home/home.component').then((m) => m.HomeComponent),
      },
      {
        path: 'products',
        loadComponent: () =>
          import('./features/products/product-list/product-list.component').then(
            (m) => m.ProductListComponent
          ),
      },
      {
        path: 'products/:id',
        loadComponent: () =>
          import('./features/products/product-detail/product-detail.component').then(
            (m) => m.ProductDetailComponent
          ),
      },
      {
        path: 'about',
        loadComponent: () =>
          import('./features/info/about/about.component').then((m) => m.AboutComponent),
      },
      {
        path: 'contact',
        loadComponent: () =>
          import('./features/info/contact/contact.component').then((m) => m.ContactComponent),
      },
      {
        path: 'privacy',
        loadComponent: () =>
          import('./features/info/privacy/privacy.component').then((m) => m.PrivacyComponent),
      },
      {
        path: 'terms',
        loadComponent: () =>
          import('./features/info/terms/terms.component').then((m) => m.TermsComponent),
      },
      {
        path: 'shipping',
        loadComponent: () =>
          import('./features/info/shipping-policy/shipping-policy.component').then(
            (m) => m.ShippingPolicyComponent
          ),
      },
    ],
  },
  { path: '**', redirectTo: '' },
];
