import { Component, ElementRef, HostListener, OnDestroy, OnInit, ViewChild } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { Subscription } from 'rxjs';
import { AuthService } from '../../services/auth.service';
import { CustomerService } from '../../services/customer.service';
import { SearchService } from '../../services/search.service';

type SearchTheme = 'customers' | 'products' | 'orders' | 'quick-sale';

interface SearchOption {
  key: string;
  label: string;
  description: string;
  example: string;
}

interface SearchConfig {
  title: string;
  options: readonly SearchOption[];
}

// Keep the option labels and expressions together for the shared search panel.
const SEARCH_CONFIG: Record<SearchTheme, SearchConfig> = {
  customers: {
    title: 'Customer',
    options: [
      { key: 'exact', label: 'Exact Match', description: 'Match an entire field value.', example: '"Sarah Johnson"' },
      { key: 'name', label: 'Customer', description: 'Search only customer names.', example: 'name:Sarah' },
      { key: 'phone', label: 'Phone Number', description: 'Search only phone numbers.', example: 'phone:555' },
      { key: 'email', label: 'Email', description: 'Search only email addresses.', example: 'email:example.com' },
      { key: 'notes', label: 'Notes', description: 'Search only customer notes.', example: 'notes:pickup' }
    ]
  },
  products: {
    title: 'Product',
    options: [
      { key: 'exact', label: 'Exact Match', description: 'Match an entire field value.', example: '"Eggs"' },
      { key: 'name', label: 'Product', description: 'Search only product names.', example: 'name:Eggs' },
      { key: 'inventory', label: 'Inventory', description: 'Match the exact inventory quantity.', example: 'inventory:4' },
      { key: 'status', label: 'Stock Status', description: 'Match In Stock, Low Stock, or Critical Level.', example: 'status:Low Stock' },
      { key: 'price', label: 'Price', description: 'Match the exact price.', example: 'price:5' }
    ]
  },
  orders: {
    title: 'Order',
    options: [
      { key: 'exact', label: 'Exact Match', description: 'Match an entire field value.', example: '"Paid"' },
      { key: 'order', label: 'Order #', description: 'Match the exact order number.', example: 'order:1014' },
      { key: 'customer', label: 'Customer', description: 'Search only customer names.', example: 'customer:Sarah' },
      { key: 'date', label: 'Order Date', description: 'Search only order dates.', example: 'date:12/08/26' },
      { key: 'item', label: 'Order Summary', description: 'Search only order items and quantities.', example: 'item:Eggs' },
      { key: 'amount', label: 'Total', description: 'Match the exact order total.', example: 'amount:20' },
      { key: 'status', label: 'Payment Status', description: 'Match Paid or Unpaid exactly.', example: 'status:Paid' },
      { key: 'payment-date', label: 'Payment Date', description: 'Search only payment dates.', example: 'payment-date:12/08/26' }
    ]
  },
  'quick-sale': {
    title: 'Quick Sales',
    options: [
      { key: 'exact', label: 'Exact Match', description: 'Match an exact product name, quantity, or amount.', example: '"Eggs"' },
      { key: 'date', label: 'Date', description: 'Search only the Date column.', example: 'date:12/08/26' },
      { key: 'item', label: 'Item Sold', description: 'Search only the Item Sold column.', example: 'item:Eggs' },
      { key: 'qty', label: 'Number Sold', description: 'Search only the Number Sold column.', example: 'qty:4' },
      { key: 'amount', label: 'Money Received', description: 'Search only the Money Received column.', example: 'amount:20' }
    ]
  }
};

const SEARCH_PREFIXES = new Set(
  Object.values(SEARCH_CONFIG).flatMap(config =>
    config.options.filter(option => option.key !== 'exact').map(option => option.key)
  )
);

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
  showSearchOptions = false;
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
          this.showSearchOptions = false;
          // Carry the search value across list pages, not an unsupported filter.
          const config = this.searchConfig;
          const colon = this.searchText.indexOf(':');
          const prefix = this.searchText.slice(0, colon).trim().toLowerCase();
          if (config && colon >= 0 && SEARCH_PREFIXES.has(prefix) &&
              !config.options.some(option => option.key === prefix)) {
            this.onSearchInput(this.searchText.slice(colon + 1).trim());
          }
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

  // Select the appropriate search configuration and color for each list page.
  get searchTheme(): SearchTheme | null {
    if (this.isFormPage) {
      return null;
    }

    const path = this.router.url.split('?')[0];
    switch (path) {
      case '/customers': return 'customers';
      case '/products': return 'products';
      case '/orders': return 'orders';
      case '/quick-sale': return 'quick-sale';
      default: return null;
    }
  }

  get searchConfig(): SearchConfig | null {
    const theme = this.searchTheme;
    return theme ? SEARCH_CONFIG[theme] : null;
  }

  toggleSearchOptions(): void {
    this.showSearchOptions = !this.showSearchOptions;
  }

  // Apply a filter without losing an already entered search value.
  applySearchOption(option: string): void {
    if (!this.searchConfig?.options.some(entry => entry.key === option)) {
      return;
    }

    let value = this.searchText.trim();
    const colon = value.indexOf(':');
    if (colon >= 0 && SEARCH_PREFIXES.has(value.slice(0, colon).toLowerCase())) {
      value = value.slice(colon + 1).trim();
    }

    if (value.startsWith('"') && value.endsWith('"')) {
      value = value.slice(1, -1);
    }

    const query = option === 'exact' ? `"${value}"` : `${option}:${value}`;
    this.onSearchInput(query);
    this.showSearchOptions = false;

    requestAnimationFrame(() => {
      const input = this.searchInput?.nativeElement;
      if (!input || this.searchText !== query) {
        return;
      }

      if (input.value !== query) {
        input.value = query;
      }

      input.focus();
      const cursorPosition = option === 'exact' ? query.length - 1 : query.length;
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
    this.showSearchOptions = false;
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
    if (target && !target.closest('.management-search-help')) {
      this.showSearchOptions = false;
    }
  }

  // Close search assistance when the Escape key is pressed.
  @HostListener('document:keydown.escape')
  closeSearchOptions(): void {
    this.showSearchOptions = false;
  }
}
