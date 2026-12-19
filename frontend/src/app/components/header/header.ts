import { Component, ElementRef, HostListener, OnDestroy, OnInit, ViewChild } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { Subscription } from 'rxjs';
import { AuthService } from '../../services/auth.service';
import { CustomerService } from '../../services/customer.service';
import { SearchService } from '../../services/search.service';

@Component({
  selector: 'app-header',
  standalone: false,
  templateUrl: './header.html',
  styleUrl: './header.css',
})
export class Header implements OnInit, OnDestroy {
  infoMessage = '';
  searchText = '';
  showSearchCategories = false;
  showQuickSaleSearchOptions = false;
  customerCount: number | null = null;
readonly searchCategories = [ 
  { label: 'Customers', path: '/customers' },
  { label: 'Products & Inv', path: '/products' },
  { label: 'Orders & Pymt', path: '/orders' },
  { label: 'Quick Sales History', path: '/quick-sale' },  
];
  private readonly subscriptions = new Subscription();

  @ViewChild('appSearchInput') searchInput?: ElementRef<HTMLInputElement>;

  constructor(
    private authService: AuthService,
    private router: Router,
    private searchService: SearchService,
    private customerService: CustomerService
  ) {}

  ngOnInit(): void {
    this.searchText = this.searchService.query;

    if (this.router.url.split('?')[0] !== '/login') {
      this.loadCustomerCount();
    }

    this.subscriptions.add(
      this.searchService.query$.subscribe((query) => {
        this.searchText = query;
      })
    );

    this.subscriptions.add(
      this.router.events.subscribe((event) => {
        if (event instanceof NavigationEnd) {
          this.showQuickSaleSearchOptions = false;
          if (event.urlAfterRedirects.split('?')[0] !== '/login') {
            this.loadCustomerCount();
          } else {
            this.customerCount = null;
          }
          // Wait until Angular has finished rendering
          setTimeout(() => {
            const searchInputIsFocused =
              document.activeElement === this.searchInput?.nativeElement;

            if (searchInputIsFocused) {
              this.onSearchFocus();
            } else {
              this.showSearchCategories = false;
            }
          }, 0);
        }
      })
    );
  }

  ngOnDestroy(): void {
    this.subscriptions.unsubscribe();
  }

  private loadCustomerCount(): void {
    this.customerService.getCustomers().subscribe({
      next: (customers) => {
        this.customerCount = customers.length;
      },
      error: () => {
        this.customerCount = null;
      }
    });
  }

  onSearchInput(value: string): void {
    this.searchText = value;
    this.searchService.setQuery(value);
  }

    // Display advanced search assistance only in Quick Sales History.
    get isQuickSaleHistoryPage(): boolean {
      return (
        this.router.url.split('?')[0] === '/quick-sale' &&
        !this.isQuickSaleFormPage
      );
    }

    // Open or close the Quick Sales search assistance panel.
    toggleQuickSaleSearchOptions(): void {
      this.showQuickSaleSearchOptions =
        !this.showQuickSaleSearchOptions;
    }

    // Apply a selected search expression while preserving the search value.
    applyQuickSaleSearchOption(
      option: 'exact' | 'date' | 'item' | 'qty' | 'amount'
    ): void {
      let value = this.searchText.trim();

      // Remove an existing column-specific search expression.
      value = value.replace(/^(date:|item:|qty:|amount:)/i, '').trim();

      // Remove existing quotation marks before applying another option.
      if (value.startsWith('"') && value.endsWith('"')) {
        value = value.slice(1, -1);
      }

      const query = option === 'exact'
        ? `"${value}"`
        : `${option}:${value}`;

      this.onSearchInput(query);
      this.showQuickSaleSearchOptions = false;

      // Return focus to the search box and position the cursor.
      requestAnimationFrame(() => {
        const input = this.searchInput?.nativeElement;

        if (!input) {
          return;
        }

        // Ensure the input contains the updated query before positioning the cursor.
        if (input.value !== query) {
          input.value = query;
        }

        input.focus();

        const cursorPosition = option === 'exact'
          ? query.length - 1
          : query.length;

        input.setSelectionRange(cursorPosition, cursorPosition);
      });
    }

  clearSearch(event: MouseEvent): void {
    event.preventDefault();
    event.stopPropagation();
    this.searchText = '';
    this.searchService.clearQuery();
    this.searchInput?.nativeElement.focus();
  }

  onSearchFocus(): void {
    this.showQuickSaleSearchOptions = false;
    this.showSearchCategories = this.showsSearchCategoryDropdown();
  }

  selectSearchCategory(path: string): void {
    this.showSearchCategories = false;
    const hasSearchText = this.searchText.trim().length > 0;

    this.router.navigate([path], {
      queryParams: path === '/quick-sale'
        ? { view: 'history' }
        : {}
    }).then(() => {
      setTimeout(() => {
        if (!this.searchInput) {
          return;
        }

        this.searchInput.nativeElement.focus();

        if (hasSearchText) {
          this.searchInput.nativeElement.setSelectionRange(
            this.searchInput.nativeElement.value.length,
            this.searchInput.nativeElement.value.length
          );
        }
      }, 0);
    });
  }

    // Identify the management section being searched.
    get searchPlaceholder(): string {
      const url = this.router.url.split('?')[0];

      switch (url) {
        case '/customers':
          return 'Search Customers';

        case '/products':
          return 'Search Products';

        case '/orders':
          return 'Search Orders';

        case '/quick-sale':
          return 'Search Quick Sales';

        case '/dashboard':
        case '/reports':
          return 'Search by Category';

        default:
          return 'Search';
      }
    }

  showsSearchCategoryDropdown(): boolean {
    const url = this.router.url.split('?')[0];
    return url.startsWith('/dashboard') || url.startsWith('/reports');
  }

  get isProductFormPage(): boolean {
    const url = this.router.url.split('?')[0];
    return url === '/products/new' || /^\/products\/[^/]+\/edit$/.test(url);
  }

  get isCustomerFormPage(): boolean {
    const url = this.router.url.split('?')[0];
    return url === '/customers/new' || /^\/customers\/[^/]+\/edit$/.test(url);
  }

  get isOrderFormPage(): boolean {
    const url = this.router.url.split('?')[0];
    return url === '/orders/new' || /^\/orders\/[^/]+\/edit$/.test(url);
  }

  // Identify the Quick Sale entry form, excluding the history view.
  get isQuickSaleFormPage(): boolean {
    const urlTree = this.router.parseUrl(this.router.url);
    const url = this.router.url.split('?')[0];

    return (
      url === '/quick-sale' &&
      urlTree.queryParams['view'] !== 'history'
    );
  }

  get isFormPage(): boolean {
    return (
      this.isProductFormPage ||
      this.isCustomerFormPage ||
      this.isOrderFormPage ||
      this.isQuickSaleFormPage
    );
  }

  get formBackLink(): string {
    if (this.isProductFormPage) {
      return '/products';
    }

    if (this.isCustomerFormPage) {
      return '/customers';
    }

    if (this.isQuickSaleFormPage) {
      return '/quick-sale';
    }

    return '/orders';
  }

  // Supply query parameters for form back navigation when needed.
  get formBackQueryParams(): { view: string } | null {
    return this.isQuickSaleFormPage
      ? { view: 'history' }
      : null;
  }

  get formBackLabel(): string {
    if (this.isProductFormPage) {
      return 'Products List';
    }

    if (this.isCustomerFormPage) {
      return 'Customers List';
    }

    if (this.isQuickSaleFormPage) {
      return 'Quick Sales History';
    }

    return 'Orders List';
  }

  onProfileOption(event: MouseEvent, optionName: string): void {
    event.preventDefault();
    event.stopPropagation();
    this.infoMessage = `${optionName} is not yet available.`;
  }

  logout(event: MouseEvent): void {
    event.preventDefault();
    this.authService.logout();
    this.router.navigate(['/login']);
  }

  // This will clear the message when user clicks anywhere else on the page
  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent): void {
    const target = event.target as HTMLElement | null;

    if (!target?.closest('.profile-menu')) {
      this.infoMessage = '';
    }

    if (target && !target.closest('.search-box')) {
      this.showSearchCategories = false;
    }
    if (target && !target.closest('.quick-sale-search-help')) {
      this.showQuickSaleSearchOptions = false;
    }
  }

  // Close search assistance when the Escape key is pressed.
  @HostListener('document:keydown.escape')
  closeQuickSaleSearchOptions(): void {
    this.showQuickSaleSearchOptions = false;
  }
}
