import { Component, ElementRef, OnDestroy, OnInit, ViewChild } from '@angular/core';
import { Router } from '@angular/router';
import { Subscription } from 'rxjs';
import { CustomerService } from '../../services/customer.service';
import { OrderService } from '../../services/order.service';
import { ProductService } from '../../services/product.service';
import { SearchService } from '../../services/search.service';
import { AuthService } from '../../services/auth.service';
import { matchesManagementSearch } from '../../utils/search.util';

@Component({
  selector: 'app-orders',
  standalone: false,
  templateUrl: './orders.html',
  styleUrl: './orders.css',
})
export class Orders implements OnInit, OnDestroy {
  orders: any[] = [];
  filteredOrders: any[] = [];
  customers: any[] = [];
  products: any[] = [];
  selectedOrder: any = null;
  errorMessage = '';
  formErrorMessage = '';
  calculatedTotalSuggestion: number | null = null;
  isLoading = false;
  searchQuery = '';
  businessTimeZone = '';
  isLoadingBusinessTimeZone = true;
  businessTimeZoneError = '';
  private pendingInlineForm = '';
  private readonly subscriptions = new Subscription();
  // Scroll to the inline form when it becomes visible.
  @ViewChild('inlineDetails')
  set inlineDetails(section: ElementRef<HTMLElement> | undefined) {
    if (section) {
      requestAnimationFrame(() => {
        if (
          section.nativeElement.isConnected &&
          section.nativeElement.getClientRects().length > 0
        ) {
          section.nativeElement.scrollIntoView({
            behavior: 'smooth',
            block: 'start'
          });
        }
      });
    }
  }

  constructor(
    private customerService: CustomerService,
    private orderService: OrderService,
    private productService: ProductService,
    private router: Router,
    private searchService: SearchService,
    private authService: AuthService
  ) {}  

  ngOnInit(): void {
    this.subscriptions.add(
      this.searchService.query$.subscribe((query) => {
        this.searchQuery = query;
        this.applySearch();
      })
    );
    if (window.matchMedia('(min-width: 768px)').matches) {
      this.pendingInlineForm =
        this.router.parseUrl(this.router.url).queryParamMap.get('inline') ?? '';
    }
    this.loadOrders();
    this.loadBusinessTimeZone();    
    this.loadCustomers();
    this.loadProducts();
  }

  ngOnDestroy(): void {
    this.subscriptions.unsubscribe();
  }

  loadOrders(): void {
    this.isLoading = true;
    this.errorMessage = '';

    this.orderService.getOrders().subscribe({
      next: (orders) => {
        // Quick Sales are managed on the Quick Sale page.
        this.orders = orders.filter(
          (order: any) => order.orderSource !== 'Quick Sale'
        );

        this.applySearch();
        this.isLoading = false;
        this.openRequestedInlineForm();
      },
      error: () => {
        this.errorMessage = 'Failed to load orders.';
        this.isLoading = false;
        this.pendingInlineForm = '';
      }
    });
  }

  // Retrieve the business owner's saved time zone.
  private loadBusinessTimeZone(): void {
    this.isLoadingBusinessTimeZone = true;
    this.businessTimeZoneError = '';

    this.subscriptions.add(
      this.authService.getCurrentUser().subscribe({
        next: (response) => {
          this.businessTimeZone = response.user.timeZone || '';

          if (!this.businessTimeZone) {
            this.businessTimeZoneError =
              'The business time zone is not configured.';
          }

          this.isLoadingBusinessTimeZone = false;
          this.openRequestedInlineForm();
        },

        error: () => {
          this.businessTimeZoneError =
            'Failed to retrieve the business time zone.';

          this.isLoadingBusinessTimeZone = false;
        }
      })
    );
  }

  loadProducts(): void {
    this.productService.getProducts().subscribe({
      next: (products) => {
        this.products = products;
      },
      error: () => {
        this.errorMessage = 'Failed to load products.';
      }
    });
  }

  loadCustomers(): void {
    this.customerService.getCustomers().subscribe({
      next: (customers) => {
        this.customers = customers;
      },
      error: () => {
        this.errorMessage = 'Failed to load customers.';
      }
    });
  }

  getOrderSummary(order: any): string {
    if (!order.items || order.items.length === 0) {
      return '';
    }

    return order.items
      .map((item: any) => `${item.productName} x${item.quantity}`)
      .join(', ');
  }

  // Wait until orders and the business time zone are ready.
  private openRequestedInlineForm(): void {
    if (
      !this.pendingInlineForm ||
      this.isLoading ||
      this.isLoadingBusinessTimeZone ||
      !this.businessTimeZone
    ) {
      return;
    }

    const inline = this.pendingInlineForm;
    this.pendingInlineForm = '';

    if (inline === 'new') {
      this.addOrderInline();
    } else {
      const order = this.orders.find(
        order => order._id === inline
      );

      if (order) {
        this.selectOrder(order);
      }
    }
  }

  addOrderInline(): void {
    if (this.isLoadingBusinessTimeZone || !this.businessTimeZone) {
      return;
    }
    this.formErrorMessage = '';
    this.calculatedTotalSuggestion = null;
    this.selectedOrder = {
      orderNumber: '',
      customerId: '',
      customerNameInput: '',
      showCustomerDropdown: false,
      orderDateInput: this.getTodayInputValue(),
      paymentDateInput: '',
      items: [
        {
          productId: '',
          productName: '',
          quantity: 1,
          unitPrice: 0,
          lineTotal: 0,
          selected: false
        }
      ],
      orderTotal: 0,
      paymentStatus: 'Unpaid'
    };
  }

  selectOrder(order: any): void {
    this.formErrorMessage = '';
    this.calculatedTotalSuggestion = null;
    this.selectedOrder = {
      ...order,
      customerId: order.customerId?._id || order.customerId,
      customerNameInput: order.customerId?.name || '',
      showCustomerDropdown: false,
      orderDateInput: order.orderDate
        ? new Date(order.orderDate).toISOString().split('T')[0]
        : '',
      paymentDateInput: order.paymentDate
        ? new Date(order.paymentDate).toISOString().split('T')[0]
        : '',
      items: order.items.map((item: any) => ({
        ...item,
        selected: false
      }))
    };
  }

  clearSelectedOrder(): void {
    this.selectedOrder = null;
    this.formErrorMessage = '';
    this.calculatedTotalSuggestion = null;
  }

  addItemToSelectedOrder(): void {
    this.selectedOrder.items.push({
      productId: '',
      productName: '',
      quantity: 1,
      unitPrice: 0,
      lineTotal: 0,
      selected: false
    });
  }

  removeSelectedItemsFromSelectedOrder(): void {
    const remainingItems = this.selectedOrder.items.filter((item: any) => !item.selected);

    if (remainingItems.length === 0) {
      this.formErrorMessage = 'An order must contain at least one item.';
      return;
    }

    this.selectedOrder.items = remainingItems;
    this.formErrorMessage = '';
  }

  onSelectedOrderCustomerNameChange(value: string): void {
    this.selectedOrder.customerNameInput = value;
    this.selectedOrder.showCustomerDropdown = true;
    const matchingCustomer = this.findCustomerByName(value);
    this.selectedOrder.customerId = matchingCustomer?._id || '';
  }

  selectCustomerForSelectedOrder(customer: any): void {
    this.selectedOrder.customerNameInput = customer.name;
    this.selectedOrder.customerId = customer._id;
    this.selectedOrder.showCustomerDropdown = false;
    this.formErrorMessage = '';
  }

  showSelectedOrderCustomerDropdown(): void {
    this.selectedOrder.showCustomerDropdown = true;
  }

  onSelectedOrderPaymentStatusChange(): void {
    if (this.selectedOrder.paymentStatus === 'Paid' && !this.selectedOrder.paymentDateInput) {
      this.selectedOrder.paymentDateInput = this.getTodayInputValue();

      if (
        this.selectedOrder.orderDateInput &&
        this.selectedOrder.paymentDateInput < this.selectedOrder.orderDateInput
      ) {
        this.selectedOrder.paymentDateInput = this.selectedOrder.orderDateInput;
      }
    }

    if (this.selectedOrder.paymentStatus === 'Unpaid') {
      this.selectedOrder.paymentDateInput = '';
    }
  }

  getCustomerMatches(query: string): any[] {
    const normalizedQuery = query.trim().toLowerCase();

    if (!normalizedQuery) {
      return [];
    }

    return this.customers
      .filter((customer) => customer.name.toLowerCase().includes(normalizedQuery))
      .slice(0, 5);
  }

  hasExactCustomerMatch(query: string): boolean {
    return !!this.findCustomerByName(query);
  }

  onSelectedOrderProductChange(index: number): void {
    const item = this.selectedOrder.items[index];
    const product = this.products.find((product) => product._id === item.productId);

    if (!product) {
      item.productName = '';
      item.unitPrice = 0;
      item.lineTotal = 0;
      this.updateSelectedOrderTotal();
      return;
    }

    item.productName = product.name;
    item.unitPrice = product.price;
    item.lineTotal = item.quantity * item.unitPrice;
    this.updateSelectedOrderTotal();
  }

  onSelectedOrderQuantityChange(item: any): void {
    item.lineTotal = item.quantity * item.unitPrice;
    this.updateSelectedOrderTotal();
  }

  updateSelectedOrderTotal(): void {
    this.selectedOrder.orderTotal = this.selectedOrder.items.reduce(
      (total: number, item: any) => total + item.lineTotal,
      0
    );
  }

  saveOrder(): void {
    this.errorMessage = '';
    this.formErrorMessage = '';
    this.calculatedTotalSuggestion = null;

    if (this.isLoadingBusinessTimeZone || !this.businessTimeZone) {
      this.formErrorMessage =
        'The business time zone must be available before saving an order.';
      return;
    }

    if (!this.selectedOrder.customerNameInput.trim()) {
      this.formErrorMessage = 'A customer name is required.';
      return;
    }

    if (this.hasInvalidCustomerNameCharacters(this.selectedOrder.customerNameInput)) {
      this.formErrorMessage = 'Customer names may only contain letters, spaces, apostrophes, hyphens, and periods.';
      return;
    }

    const matchingCustomer = this.findCustomerByName(this.selectedOrder.customerNameInput);

    if (!matchingCustomer) {
      this.formErrorMessage = 'Customer name must match an existing customer.';
      return;
    }

    this.selectedOrder.customerId = matchingCustomer._id;

    if (!this.selectedOrder.orderDateInput) {
      this.formErrorMessage = 'An order date is required.';
      return;
    }

    if (!this.isValidDateInput(this.selectedOrder.orderDateInput)) {
      this.formErrorMessage = 'Order date must be a valid date.';
      return;
    }

    if (!this.selectedOrder.items || this.selectedOrder.items.length === 0) {
      this.formErrorMessage = 'Selecting a product is required for an order.';
      return;
    }

    if (this.selectedOrder.items.some((item: any) => !item.productId)) {
      this.formErrorMessage = 'Selecting a product is required for an order.';
      return;
    }

    if (this.selectedOrder.items.some((item: any) => Number(item.quantity) < 1)) {
      this.formErrorMessage = 'Quantity must be 1 or greater.';
      return;
    }

    if (this.selectedOrder.items.some((item: any) => !Number.isInteger(Number(item.quantity)))) {
      this.formErrorMessage = 'Quantity must be a whole number.';
      return;
    }

    const calculatedOrderTotal = this.calculateSelectedOrderTotal();

    if (this.roundCurrency(Number(this.selectedOrder.orderTotal)) !== calculatedOrderTotal) {
      this.formErrorMessage = 'Total must come from the sum of the order items.';
      this.calculatedTotalSuggestion = calculatedOrderTotal;
      return;
    }

    if (this.selectedOrder.paymentDateInput) {
      if (!this.isValidDateInput(this.selectedOrder.paymentDateInput)) {
        this.formErrorMessage = 'Payment date must be a valid date.';
        return;
      }

      if (this.selectedOrder.paymentDateInput < this.selectedOrder.orderDateInput) {
        this.formErrorMessage = 'Payment date must be on or after the order date.';
        return;
      }
    }

    if (this.selectedOrder.paymentStatus === 'Paid' && !this.selectedOrder.paymentDateInput) {
      this.selectedOrder.paymentDateInput = this.getTodayInputValue();

      if (this.selectedOrder.paymentDateInput < this.selectedOrder.orderDateInput) {
        this.selectedOrder.paymentDateInput = this.selectedOrder.orderDateInput;
      }
    }

    if (this.selectedOrder.paymentStatus === 'Unpaid') {
      this.selectedOrder.paymentDateInput = '';
    }

    if (this.selectedOrder.paymentDateInput && this.selectedOrder.paymentDateInput < this.selectedOrder.orderDateInput) {
      this.formErrorMessage = 'Payment date must be on or after the order date.';
      return;
    }

    const orderToSave = {
      customerId: this.selectedOrder.customerId,
      orderDate: this.selectedOrder.orderDateInput,
      items: this.selectedOrder.items.map((item: any) => ({
        productId: item.productId,
        productName: item.productName,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        lineTotal: item.quantity * item.unitPrice
      })),
      orderTotal: this.selectedOrder.items.reduce(
        (total: number, item: any) => total + item.quantity * item.unitPrice,
        0
      ),
      paymentStatus: this.selectedOrder.paymentStatus,
      paymentDate: this.selectedOrder.paymentDateInput || null
    };

    if (this.selectedOrder._id) {
      this.orderService.updateOrder(this.selectedOrder._id, orderToSave).subscribe({
        next: () => {
          this.clearSelectedOrder();
          this.loadOrders();
        },
        error: () => this.errorMessage = 'Failed to update order.'
      });
    } else {
      this.orderService.createOrder(orderToSave).subscribe({
        next: () => {
          this.clearSelectedOrder();
          this.loadOrders();
        },
        error: () => this.errorMessage = 'Failed to create order.'
      });
    }
  }

  applyCalculatedTotal(): void {
    this.selectedOrder.orderTotal = this.calculateSelectedOrderTotal();
    this.calculatedTotalSuggestion = null;
    this.formErrorMessage = '';
  }

  deleteOrder(id: string): void {
    if (!confirm('Are you sure you want to delete this order?')) {
      return;
    }

    this.orderService.deleteOrder(id).subscribe({
      next: () => {
        this.clearSelectedOrder();
        this.loadOrders();
      },
      error: () => this.errorMessage = 'Failed to delete order.'
    });
  }

  goToReports(): void {
    this.router.navigate(['/reports'], {
      queryParams: {
        reportType: 'Orders & Payments',
        source: 'orders'
      }
    });
  }

  private applySearch(): void {
    if (!this.searchQuery.trim()) {
      this.filteredOrders = [...this.orders];
      return;
    }

    this.filteredOrders = this.orders.filter((order) =>
      matchesManagementSearch(this.searchQuery, [
        { key: 'order', value: order.orderNumber, kind: 'identifier' },
        { key: 'customer', value: order.customerId?.name },
        { key: 'date', value: order.orderDate, kind: 'date' },
        { key: 'item', value: this.getOrderSummary(order) },
        { key: 'amount', value: order.orderTotal, kind: 'money' },
        { key: 'status', value: order.paymentStatus, kind: 'status' },
        { key: 'payment-date', value: order.paymentDate, kind: 'date' }
      ])
    );
  }

  private calculateSelectedOrderTotal(): number {
    return this.roundCurrency(this.selectedOrder.items.reduce(
      (total: number, item: any) => total + Number(item.quantity) * Number(item.unitPrice),
      0
    ));
  }

  private findCustomerByName(name: string): any | undefined {
    const normalizedName = name.trim().toLowerCase();

    if (!normalizedName) {
      return undefined;
    }

    return this.customers.find((customer) => customer.name.toLowerCase() === normalizedName);
  }

  // Retrieve today's calendar date in the business owner's time zone.
  private getTodayInputValue(): string {
    if (!this.businessTimeZone) {
      return '';
    }

    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: this.businessTimeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(new Date());

    const year = parts.find(part => part.type === 'year')?.value;
    const month = parts.find(part => part.type === 'month')?.value;
    const day = parts.find(part => part.type === 'day')?.value;

    return `${year}-${month}-${day}`;
  }

  private isValidDateInput(value: string): boolean {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      return false;
    }

    const date = new Date(`${value}T00:00:00.000Z`);

    return (
      !Number.isNaN(date.getTime()) &&
      date.toISOString().slice(0, 10) === value
    );
  }

  private roundCurrency(value: number): number {
    return Math.round(value * 100) / 100;
  }

  private hasInvalidCustomerNameCharacters(value: string): boolean {
    return !/^[\p{L} .'-]+$/u.test(value.trim());
  }
}
