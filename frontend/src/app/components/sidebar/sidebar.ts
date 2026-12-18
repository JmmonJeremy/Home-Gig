import { Component, HostListener, OnDestroy, OnInit } from '@angular/core';
import { NavigationEnd, Router, Params } from '@angular/router';
import { Subscription } from 'rxjs';
import { AuthService } from '../../services/auth.service';
import { CustomerService } from '../../services/customer.service';
import { QuickSaleReportNavigationService } from '../../services/quick-sale-report-navigation.service';

@Component({
  selector: 'app-sidebar',
  standalone: false,
  templateUrl: './sidebar.html',
  styleUrl: './sidebar.css',
})
export class Sidebar implements OnInit, OnDestroy {
  mobileTopMenuOpen = false;
  mobileBottomMenuOpen = false;
  isDashboardPage = false;
  customerCount: number | null = null;

  private readonly subscriptions = new Subscription();

  constructor(
    private authService: AuthService,
    private router: Router,
    private customerService: CustomerService,
    private quickSaleReportNavigation: QuickSaleReportNavigationService
  ) {}

  ngOnInit(): void {
    this.updateDashboardPageState();

    if (this.router.url.split('?')[0] !== '/login') {
      this.loadCustomerCount();
    }

    this.subscriptions.add(
      this.router.events.subscribe((event) => {
        if (event instanceof NavigationEnd) {
          this.updateDashboardPageState();
          this.closeMobileMenus();

          if (event.urlAfterRedirects.split('?')[0] !== '/login') {
            this.loadCustomerCount();
          } else {
            this.customerCount = null;
          }
        }
      })
    );
  }

  ngOnDestroy(): void {
    this.subscriptions.unsubscribe();
  }

  toggleMobileTopMenu(event: MouseEvent): void {
    event.preventDefault();
    this.mobileBottomMenuOpen = false;
    this.mobileTopMenuOpen = !this.mobileTopMenuOpen;
  }

  toggleMobileBottomMenu(event: MouseEvent): void {
    event.preventDefault();
    this.mobileTopMenuOpen = false;
    this.mobileBottomMenuOpen = !this.mobileBottomMenuOpen;
  }

  closeMobileMenus(): void {
    this.mobileTopMenuOpen = false;
    this.mobileBottomMenuOpen = false;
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

  // Identify the active navigation section within the mobile More menu.
  get activeMoreSection(): 'customers' | 'products' | 'orders' | null {
    const section = this.router.url.split(/[?#]/)[0].split('/')[1];

    switch (section) {
      case 'customers':
        return 'customers';

      case 'products':
      case 'inventory':
        return 'products';

      case 'orders':
      case 'payments':
        return 'orders';

      default:
        return null;
    }
  }

  // Identify both the Quick Sale entry form and history view.
  get isQuickSalePage(): boolean {
    const url = this.router.url.split(/[?#]/)[0];

    return url === '/quick-sale';
  }

  // Preserve the current report parameters when navigating
  // through the regular mobile Reports link.
  get mobileReportsQueryParams(): Params | null {
    const url = this.router.url.split(/[?#]/)[0];

    // Preserve the current report selection when the
    // user taps Reports while already on the Reports page.
    if (url === '/reports') {
      return this.router.parseUrl(this.router.url).queryParams;
    }

    return null;
  }

  // Request the active Quick Sale component to perform
  // its existing Export Spreadsheet functionality.
  requestQuickSaleReport(event: MouseEvent): void {
    event.preventDefault();

    this.closeMobileMenus();

    this.quickSaleReportNavigation.requestExport();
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

  get mobileFormBackLabel(): string {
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

  logout(event: MouseEvent): void {
    event.preventDefault();
    this.closeMobileMenus();
    this.authService.logout();
    this.router.navigate(['/login']);
  }

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent): void {
    const target = event.target as HTMLElement | null;

    if (target?.closest('.sidebar-top-nav-dropdown, .sidebar-bottom-nav-dropdown')) {
      return;
    }

    this.closeMobileMenus();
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

  private updateDashboardPageState(): void {
    const url = this.router.url.split('?')[0];
    this.isDashboardPage = url.startsWith('/dashboard');
  }
}
