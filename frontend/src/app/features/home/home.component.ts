import { Component, OnInit, inject, signal } from '@angular/core';
import type {
  LandingPageData,
} from '../../core/services/product-api.service';
import { ProductApiService } from '../../core/services/product-api.service';
import { HomeHeroSectionComponent } from './sections/home-hero-section.component';
import { HomeReviewsSectionComponent } from './sections/home-reviews-section.component';

@Component({
  selector: 'app-home',
  standalone: true,
  imports: [
    HomeHeroSectionComponent,
    HomeReviewsSectionComponent,
  ],
  template: `
    <div class="mx-auto max-w-6xl space-y-20 px-4 pb-20 pt-8">
      @if (!loading()) {
        <app-home-hero-section />

        @if (recentFeedbacks().length > 0) {
          <app-home-reviews-section [feedbacks]="recentFeedbacks()" />
        }
      }
    </div>
  `,
})
export class HomeComponent implements OnInit {
  private readonly productApi = inject(ProductApiService);

  readonly loading = signal(true);
  readonly recentFeedbacks = signal<LandingPageData['recentFeedbacks']>([]);

  ngOnInit(): void {
    this.fetchHomeData();
  }

  fetchHomeData(): void {
    this.loading.set(true);
    this.productApi.getLandingPage().subscribe({
      next: (data) => {
        this.recentFeedbacks.set(data.recentFeedbacks ?? []);
        this.loading.set(false);
      },
      error: () => {
        this.loading.set(false);
      },
    });
  }
}
