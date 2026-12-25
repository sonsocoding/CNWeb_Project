import { Routes } from '@angular/router';

export const ADMIN_ROUTES: Routes = [
  {
    path: '',
    loadComponent: () =>
      import('./layout/admin-layout.component').then((m) => m.AdminLayoutComponent),
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'dashboard' },
      {
        path: 'dashboard',
        loadComponent: () =>
          import('./dashboard/dashboard.component').then((m) => m.AdminDashboardComponent),
      },
      {
        path: 'products',
        loadComponent: () =>
          import('./products/product-list/product-list.component').then(
            (m) => m.AdminProductListComponent
          ),
      },
      {
        path: 'categories',
        loadComponent: () =>
          import('./categories/category-list/category-list.component').then(
            (m) => m.AdminCategoryListComponent
          ),
      },
      {
        path: 'users',
        loadComponent: () =>
          import('./users/user-list.component').then((m) => m.AdminUserListComponent),
      },
      {
        path: 'products/:id',
        loadComponent: () =>
          import('./products/product-form/product-form.component').then(
            (m) => m.AdminProductFormComponent
          ),
      },
    ],
  },
];
