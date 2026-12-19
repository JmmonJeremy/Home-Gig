import { Component, OnInit, OnDestroy, ElementRef, ViewChild, ViewChildren, QueryList } from '@angular/core';
import { ProductService } from '../../services/product.service';
import { QuickSaleService, QuickSaleHistoryItem, QuickSaleYearlyTotal } from '../../services/quick-sale.service';
import { ActivatedRoute, Router } from '@angular/router';
import { Subscription, forkJoin, map, catchError, of } from 'rxjs';
import { AuthService } from '../../services/auth.service';
import { SearchService } from '../../services/search.service';
import { getBusinessDate } from '../../utils/business-date';
import { QuickSaleReportNavigationService } from '../../services/quick-sale-report-navigation.service';

interface QuickSaleProduct {
  _id: string;
  name: string;
  price: number;
}

@Component({
  selector: 'app-quick-sale',
  standalone: false,
  templateUrl: './quick-sale.html',
  styleUrl: './quick-sale.css'
})
export class QuickSale implements OnInit, OnDestroy {
  products: QuickSaleProduct[] = [];

  // Past Quick Sales view
  showHistory = false;

  // Display the Quick Sale details form beneath the history on desktop.
  showInlineForm = false;
  // Locate the visible individual transaction table for automatic scrolling.
  @ViewChildren('historyTransactionPicker')
  historyTransactionPickers!: QueryList<ElementRef<HTMLElement>>;
  // Scroll to the inline form after Angular renders it.
  @ViewChild('inlineQuickSaleDetails')
  set inlineQuickSaleDetails(
    section: ElementRef<HTMLElement> | undefined
  ) {
    if (section) {
      requestAnimationFrame(() => {
        if (section.nativeElement.isConnected && !this.selectedHistoryGroup) {
          section.nativeElement.scrollIntoView({
            behavior: 'smooth',
            block: 'start'
          });
        }
      });
    }
  }

  // State used when editing an individual Quick Sale.
  editingQuickSaleId: string | null = null;
  editingOrderNumber = '';
  isLoadingEdit = false;
  editLoaded = false;

  private editLoadSubscription?: Subscription;

  private originalEditProduct: QuickSaleProduct | null = null;

  // Grouped history entry whose individual transactions are displayed.
  selectedHistoryGroup: QuickSaleHistoryItem | null = null;
  // Unsaved transaction being entered within the selected history group.
  newHistoryTransaction: {
    quantity: number | null;
    unitPrice: number | null;
  } | null = null;

  historyTransactionError = '';
  historyTransactionSuccess = '';

  // Track expanded transaction details in the compact layout.
  expandedHistoryTransactionIds = new Set<string>();
  // Track selected transactions across desktop and compact layouts.
  selectedHistoryTransactionIds = new Set<string>();

  // Automatically expand the new transaction when it is opened.
  newHistoryTransactionExpanded = true;

  get isEditMode(): boolean {
    return this.editingQuickSaleId !== null;
  }

  // Monitor navigation between the Quick Sale entry and history views.
  private readonly subscriptions = new Subscription();

  appliedHistoryStartDate = '';
  appliedHistoryEndDate = '';

  historyStartDate = '';
  historyEndDate = '';

  historyItems: QuickSaleHistoryItem[] = [];
  historyTotalReceived = 0;
  historyTotalQuantitySold = 0;

  // Search query used to filter the displayed Quick Sales history.
  searchQuery = '';

  yearlyTotals: QuickSaleYearlyTotal[] = [];
  selectedYear: number | null = null;

  isLoadingHistory = false;
  isLoadingYearlyTotals = false;

  historyErrorMessage = '';

  isLoadingProducts = false;
  isSubmitting = false;

  // Business owner's saved time zone.
  businessTimeZone = '';
  isLoadingBusinessTimeZone = true;

  errorMessage = '';
  successMessage = '';

  quickSale = {
    datePurchased: '',
    productId: '',
    quantity: 1,
    unitPrice: null as number | null
  };

  constructor(
    private productService: ProductService,
    private quickSaleService: QuickSaleService,
    private router: Router,
    private authService: AuthService,
    private route: ActivatedRoute,
    private searchService: SearchService,
    private quickSaleReportNavigation: QuickSaleReportNavigationService
  ) {}

  ngOnInit(): void {
    // Reuse the existing report navigation functionality when
    // requested by the mobile footer Reports link.
    this.subscriptions.add(
      this.quickSaleReportNavigation.exportRequested$.subscribe(() => {
        this.exportSpreadsheet();
      })
    );
    this.subscriptions.add(
      this.route.queryParamMap.subscribe((params) => {
        const requestedHistory = params.get('view') === 'history';
        const requestedInline = requestedHistory && params.get('inline') === '1';
        const wasHistory = this.showHistory;
        const wasInline = this.showInlineForm;
        const requestedEditId = requestedHistory && !requestedInline
          ? null
          : params.get('editId');
        const wasEditing = this.isEditMode;
        // Preserve unsaved form values when moving the same
        // Quick Sale between the inline and dedicated forms.
        const preserveFormDraft =
          this.editingQuickSaleId === requestedEditId &&
          (
            (wasInline && !requestedHistory) ||
            (!wasHistory && requestedInline)
          );

        if (
          this.showHistory === requestedHistory &&
          this.showInlineForm === requestedInline &&
          this.editingQuickSaleId === requestedEditId
        ) {
          return;
        }

        if (!preserveFormDraft) {
        // Cancel any previous transaction retrieval request.
        this.editLoadSubscription?.unsubscribe();
        }

        this.showHistory = requestedHistory;
        this.showInlineForm = requestedInline;
        this.editingQuickSaleId = requestedEditId;

        if (!preserveFormDraft) {
        this.editingOrderNumber = '';
        this.originalEditProduct = null;
        this.isLoadingEdit = false;
        this.editLoaded = false;
        }
        this.closeHistoryTransactionPicker();
        this.historyErrorMessage = '';

        if ((!this.showHistory || this.showInlineForm) && !preserveFormDraft) {
          this.errorMessage = '';
          this.successMessage = '';

          this.resetForm();

          if (this.editingQuickSaleId !== null) {
            this.loadQuickSaleForEdit(this.editingQuickSaleId);
          }
        }

        if (
          this.showHistory &&
          (!this.showInlineForm || !wasHistory) &&
          !this.isLoadingBusinessTimeZone &&
          this.businessTimeZone
        ) {
          // Restore the previously applied history dates after editing.
          if (
            (wasEditing || wasInline || this.showInlineForm) &&
            this.appliedHistoryStartDate &&
            this.appliedHistoryEndDate
          ) {
            this.historyStartDate = this.appliedHistoryStartDate;
            this.historyEndDate = this.appliedHistoryEndDate;

            this.loadQuickSaleHistory();
          } else {
            this.resetHistoryToCurrentMonth();
          }

          this.loadYearlyTotals();
        }
      })
    );

    // Monitor the shared application search query.
    this.subscriptions.add(
      this.searchService.query$.subscribe((query) => {
        this.searchQuery = query;
      })
    );

    this.loadBusinessTimeZone();
    this.loadProducts();
  }

  // Clean up navigation subscriptions when leaving the page.
  ngOnDestroy(): void {
    this.subscriptions.unsubscribe();
  }

  // Retrieve the business owner's saved time zone.
  loadBusinessTimeZone(): void {
    this.isLoadingBusinessTimeZone = true;

    this.authService.getCurrentUser().subscribe({
      next: (response) => {
        this.businessTimeZone = response.user.timeZone;

        if (!this.isEditMode) {
          this.quickSale.datePurchased =
            this.getTodayInputValue();
        }

        this.isLoadingBusinessTimeZone = false;

        // Load history if the page was opened directly in history view.
        if (this.showHistory) {
          this.resetHistoryToCurrentMonth();
          this.loadYearlyTotals();
        }
      },
      error: () => {
        this.errorMessage =
          'Failed to retrieve the business time zone.';

        this.isLoadingBusinessTimeZone = false;
      }
    });
  }

  // Determines whether the user has selected a different date range.
  get hasUnappliedHistoryDateChanges(): boolean {
    return (
      this.historyStartDate !== this.appliedHistoryStartDate ||
      this.historyEndDate !== this.appliedHistoryEndDate
    );
  }

  // Determines whether the selected dates represent the current month.
  get isCurrentMonthSelected(): boolean {
    const today = this.getTodayInputValue();
    const currentMonthStart = `${today.substring(0, 7)}-01`;

    return (
      this.historyStartDate === currentMonthStart &&
      this.historyEndDate === today
    );
  }

  // Filter the displayed Quick Sales history using the shared search query.
  get filteredHistoryItems(): QuickSaleHistoryItem[] {
    const query = this.searchQuery.trim().toLowerCase();

    if (!query) {
      return this.historyItems;
    }

    return this.historyItems.filter((sale) => {
      // Search only the Date column using supported date formats.
      if (query.startsWith('date:')) {
        const value = query.slice(5).trim();

        return (
          value !== '' &&
          this.matchesHistoryDate(sale.date, value)
        );
      }

      // Search only the Item Sold column using partial matching.
      if (query.startsWith('item:')) {
        const value = query.slice(5).trim();

        return (
          value !== '' &&
          sale.productName.toLowerCase().includes(value)
        );
      }

      // Search for an exact quantity sold.
      if (query.startsWith('qty:')) {
        const value = query.slice(4).trim();

        return (
          value !== '' &&
          Number(sale.quantitySold) === Number(value)
        );
      }

      // Search for an exact monetary amount.
      if (query.startsWith('amount:')) {
        const value = query.slice(7).replace(/[$,]/g, '').trim();

        return (
          value !== '' &&
          Number(sale.moneyReceived) === Number(value)
        );
      }

      // Search for exact field values using quotation marks.
      if (query.startsWith('"') && query.endsWith('"')) {
        const exactQuery = query.slice(1, -1).trim();

        return exactQuery !== '' && (
          sale.productName.toLowerCase() === exactQuery ||
          String(sale.quantitySold) === exactQuery ||
          String(sale.moneyReceived) === exactQuery ||
          sale.moneyReceived.toFixed(2) === exactQuery ||
          `$${sale.moneyReceived.toFixed(2)}` === exactQuery
        );
      }

      // General search with partial matching.
      return (
        sale.productName.toLowerCase().includes(query) ||
        this.matchesHistoryDate(sale.date, query) ||
        String(sale.quantitySold).includes(query) ||
        String(sale.moneyReceived).includes(query) ||
        sale.moneyReceived.toFixed(2).includes(query) ||
        `$${sale.moneyReceived.toFixed(2)}`.includes(query)
      );
    });
  }

  // Match Quick Sale dates using multiple common date formats.
  private matchesHistoryDate(date: string, query: string): boolean {
    const [year, month, day] = date.split('-');

    const monthNumber = String(Number(month));
    const dayNumber = String(Number(day));
    const shortYear = year.slice(-2);

    // Treat hyphens and forward slashes as equivalent separators.
    const normalizedQuery = query.replace(/-/g, '/');

    // Supported date search formats.
    const dateFormats = [
      year,
      shortYear,
      month,
      monthNumber,
      day,
      dayNumber,

      // Month and day without a year.
      `${month}/${day}`,
      `${monthNumber}/${day}`,
      `${month}/${dayNumber}`,
      `${monthNumber}/${dayNumber}`,

      // Dates with a two-digit year.
      `${month}/${day}/${shortYear}`,
      `${monthNumber}/${day}/${shortYear}`,
      `${month}/${dayNumber}/${shortYear}`,
      `${monthNumber}/${dayNumber}/${shortYear}`,

      // Dates with a four-digit year.
      `${month}/${day}/${year}`,
      `${monthNumber}/${day}/${year}`,
      `${month}/${dayNumber}/${year}`,
      `${monthNumber}/${dayNumber}/${year}`,

      // Original ISO date and year/month formats.
      `${year}/${month}/${day}`,
      `${year}/${monthNumber}/${dayNumber}`,
      `${year}/${month}`,
      `${year}/${monthNumber}`
    ];

    return dateFormats.includes(normalizedQuery);
  }

  // Retrieve the original Quick Sale and populate the existing form.
  private loadQuickSaleForEdit(id: string): void {
    this.isLoadingEdit = true;
    this.editLoaded = false;

    this.editLoadSubscription =
      this.quickSaleService.getQuickSaleById(id).subscribe({
        next: (response) => {
          const sale = response.quickSale;

          if (sale.items.length !== 1) {
            this.errorMessage =
              'This Quick Sale cannot be edited using the single-product form.';

            this.isLoadingEdit = false;
            return;
          }

          const item = sale.items[0];

          this.editingOrderNumber = sale.orderNumber;

          this.originalEditProduct = {
            _id: item.productId,
            name: item.productName,
            price: item.unitPrice
          };

          this.quickSale = {
            datePurchased: sale.orderDate.slice(0, 10),
            productId: item.productId,
            quantity: item.quantity,
            unitPrice: item.unitPrice
          };

          this.editLoaded = true;
          this.isLoadingEdit = false;
        },
        error: (error) => {
          this.errorMessage =
            error?.error?.message ||
            'Failed to retrieve Quick Sale.';

          this.isLoadingEdit = false;
        }
      });

    this.subscriptions.add(this.editLoadSubscription);
  }

  loadProducts(): void {
    this.isLoadingProducts = true;

    this.productService.getProducts().subscribe({
      next: (products) => {
        this.products = products;
        this.isLoadingProducts = false;
      },
      error: () => {
        this.errorMessage = 'Failed to load products.';
        this.isLoadingProducts = false;
      }
    });
  }

  // Include the original historical product if it is no longer active.
  get selectableProducts(): QuickSaleProduct[] {
    if (
      this.originalEditProduct &&
      !this.products.some(
        product => product._id === this.originalEditProduct?._id
      )
    ) {
      return [this.originalEditProduct, ...this.products];
    }

    return this.products;
  }

  onProductChange(): void {
    // Restore the original transaction price if its product is reselected.
    if (
      this.originalEditProduct &&
      this.quickSale.productId === this.originalEditProduct._id
    ) {
      this.quickSale.unitPrice = this.originalEditProduct.price;
      return;
    }
    const selectedProduct = this.products.find(
      product => product._id === this.quickSale.productId
    );

    this.quickSale.unitPrice = selectedProduct
      ? selectedProduct.price
      : null;
  }

  get totalReceived(): number {
    const quantity = Number(this.quickSale.quantity);
    const unitPrice = Number(this.quickSale.unitPrice);

    if (
      !Number.isFinite(quantity) ||
      !Number.isFinite(unitPrice) ||
      quantity < 1 ||
      unitPrice < 0 ||
      this.quickSale.unitPrice === null
    ) {
      return 0;
    }

    return Math.round(quantity * unitPrice * 100) / 100;
  }

  onSubmit(): void {
    if (
      this.isSubmitting ||
      (this.isEditMode && !this.editLoaded)
    ) {
      return;
    }
    this.errorMessage = '';
    this.successMessage = '';

    // Ensure the business time zone is available.
    if (this.isLoadingBusinessTimeZone || !this.businessTimeZone) {
      this.errorMessage =
        'The business time zone is not available yet.';
      return;
    }

    if (!this.isValidDate(this.quickSale.datePurchased)) {
      this.errorMessage = 'Please enter a valid Date Purchased.';
      return;
    }

    // Prevent recording Quick Sales for future dates.
    if (this.quickSale.datePurchased > this.getTodayInputValue()) {
      this.errorMessage = 'Date Purchased cannot be in the future.';
      return;
    }

    if (!this.quickSale.productId) {
      this.errorMessage = 'Please select an item sold.';
      return;
    }

    if (!Number.isInteger(Number(this.quickSale.quantity)) ||
        Number(this.quickSale.quantity) < 1) {
      this.errorMessage = 'Number Sold must be a positive whole number.';
      return;
    }

    if (
      this.quickSale.unitPrice === null ||
      !Number.isFinite(Number(this.quickSale.unitPrice)) ||
      Number(this.quickSale.unitPrice) < 0 ||
      !Number.isInteger(
        Number((Number(this.quickSale.unitPrice) * 100).toFixed(6))
      )
    ) {
      this.errorMessage =
        'Money Received must be a valid amount with no more than two decimal places.';
      return;
    }

    this.isSubmitting = true;

    const quickSalePayload = {
      datePurchased: this.quickSale.datePurchased,
      productId: this.quickSale.productId,
      quantity: Number(this.quickSale.quantity),
      unitPrice: Number(this.quickSale.unitPrice)
   };

    const editedId = this.editingQuickSaleId;
    const wasInline = this.showInlineForm;

    const saveRequest = editedId !== null
      ? this.quickSaleService.updateQuickSale(
          editedId,
          quickSalePayload
        )
      : this.quickSaleService.createQuickSale(
          quickSalePayload
        );

    saveRequest.subscribe({
      next: (response) => {
        this.successMessage =
          editedId !== null
            ? `Quick Sale ${response.quickSale.orderNumber} updated successfully.`
            : `Quick Sale ${response.quickSale.orderNumber} recorded successfully.`;

        this.resetForm();
        this.isSubmitting = false;
        // Return to history after updating an existing transaction.
        if ((editedId !== null && this.editingQuickSaleId === editedId) ||
            (wasInline && this.showInlineForm)) {
          this.router.navigate(['/quick-sale'], {
            queryParams: { view: 'history' }
          });
        }
      },
      error: (error) => {
        this.errorMessage =
          error?.error?.message ||
          (editedId !== null
            ? 'Failed to update Quick Sale.'
            : 'Failed to record Quick Sale.');

        this.isSubmitting = false;
      }
    });
  }

  // Initialize a new transaction using the selected group's product.
  addHistoryTransaction(sale: QuickSaleHistoryItem): void {
    if (this.isSubmitting || this.isLoadingProducts) {
      return;
    }

    this.historyTransactionError = '';
    this.historyTransactionSuccess = '';

    const product = this.products.find(
      product => product._id === sale.productId
    );

    if (!product) {
      this.historyTransactionError =
        'This product is no longer available for new Quick Sales.';
      return;
    }

    this.newHistoryTransactionExpanded = true;

    this.newHistoryTransaction = {
      quantity: 1,
      unitPrice: product.price
    };
  }

  // Select or deselect an individual saved transaction.
  toggleHistoryTransactionSelection(
    id: string,
    selected: boolean
  ): void {
    if (this.isSubmitting || this.newHistoryTransaction) {
      return;
    }

    if (selected) {
      this.selectedHistoryTransactionIds.add(id);
    } else {
      this.selectedHistoryTransactionIds.delete(id);
    }
  }

  // Determine whether every transaction is collapsed.
  get allHistoryTransactionsCollapsed(): boolean {
    return this.expandedHistoryTransactionIds.size === 0 &&
      (!this.newHistoryTransaction || !this.newHistoryTransactionExpanded);
  }

  // Determine whether every transaction is expanded.
  allHistoryTransactionsExpanded(sale: QuickSaleHistoryItem): boolean {
    return sale.transactions.every(
      transaction => this.expandedHistoryTransactionIds.has(transaction._id)
    ) && (!this.newHistoryTransaction || this.newHistoryTransactionExpanded);
  }

  // Expand all transactions within the selected history group.
  expandAllHistoryTransactions(sale: QuickSaleHistoryItem): void {
    this.expandedHistoryTransactionIds = new Set(
      sale.transactions.map(transaction => transaction._id)
    );

    this.newHistoryTransactionExpanded = true;
  }

  // Collapse all transaction details without discarding unsaved values.
  collapseAllHistoryTransactions(): void {
    this.expandedHistoryTransactionIds.clear();
    this.newHistoryTransactionExpanded = false;
  }

  // Expand or collapse an individual transaction's details.
  toggleHistoryTransaction(id: string): void {
    if (this.expandedHistoryTransactionIds.has(id)) {
      this.expandedHistoryTransactionIds.delete(id);
    } else {
      this.expandedHistoryTransactionIds.add(id);
    }
  }

  // Discard the unsaved individual transaction.
  cancelHistoryTransaction(): void {
    if (this.isSubmitting) {
      return;
    }

    this.newHistoryTransaction = null;
    this.historyTransactionError = '';
    this.historyTransactionSuccess = '';
  }

  // Validate the editable values before saving an individual transaction.
  get canSaveHistoryTransaction(): boolean {
    const transaction = this.newHistoryTransaction;

    return (
      transaction !== null &&
      transaction.quantity !== null &&
      Number.isInteger(transaction.quantity) &&
      transaction.quantity >= 1 &&
      transaction.unitPrice !== null &&
      Number.isFinite(transaction.unitPrice) &&
      transaction.unitPrice >= 0 &&
      Number.isInteger(
        Number((transaction.unitPrice * 100).toFixed(6))
      )
    );
  }

  // Calculate the amount received for the unsaved transaction.
  get newHistoryTransactionTotal(): number {
    if (!this.newHistoryTransaction ||
        !this.canSaveHistoryTransaction) {
      return 0;
    }

    return Math.round(
      Number(this.newHistoryTransaction.quantity) *
      Number(this.newHistoryTransaction.unitPrice) * 100
    ) / 100;
  }

  // Save a separate Quick Sale using the existing date and product.
  saveHistoryTransaction(sale: QuickSaleHistoryItem): void {
    const transaction = this.newHistoryTransaction;

    if (
      this.isSubmitting ||
      !transaction ||
      !this.canSaveHistoryTransaction ||
      this.selectedHistoryGroup !== sale
    ) {
      return;
    }

    if (
      !this.businessTimeZone ||
      !this.isValidDate(sale.date) ||
      sale.date > this.getTodayInputValue()
    ) {
      this.historyTransactionError =
        'The selected purchase date is invalid.';
      return;
    }

    this.historyTransactionError = '';
    this.historyTransactionSuccess = '';
    this.isSubmitting = true;

    const payload = {
      datePurchased: sale.date,
      productId: sale.productId,
      quantity: Number(transaction.quantity),
      unitPrice: Number(transaction.unitPrice)
    };

    this.subscriptions.add(
      this.quickSaleService.createQuickSale(payload).subscribe({
        next: (response) => {
          const savedSale = response.quickSale;

          // Update the existing history group without collapsing its table.
          if (this.historyItems.includes(sale)) {
            sale.transactions.push({
              _id: savedSale._id,
              orderNumber: savedSale.orderNumber,
              quantity: payload.quantity,
              unitPrice: payload.unitPrice,
              lineTotal: savedSale.orderTotal
            });

            sale.quantitySold += payload.quantity;
            sale.moneyReceived = Math.round(
              (sale.moneyReceived + savedSale.orderTotal) * 100
            ) / 100;

            sale.transactionCount += 1;

            // Update the totals for the displayed date range.
            this.historyTotalQuantitySold += payload.quantity;
            this.historyTotalReceived = Math.round(
              (this.historyTotalReceived + savedSale.orderTotal) * 100
            ) / 100;
          }

          this.isSubmitting = false;
          this.newHistoryTransaction = null;

          this.historyTransactionSuccess =
            `Quick Sale #${savedSale.orderNumber} recorded successfully.`;

          // Refresh yearly totals using the saved database records.
          this.loadYearlyTotals(true);
        },
        error: (error) => {
          this.isSubmitting = false;

          this.historyTransactionError =
            error?.error?.message ||
            'Failed to record Quick Sale.';
        }
      })
    );
  }

  // Delete the selected individual Quick Sale transactions.
  deleteSelectedHistoryTransactions(sale: QuickSaleHistoryItem): void {
    if (
      this.isSubmitting ||
      this.newHistoryTransaction ||
      this.selectedHistoryGroup !== sale
    ) {
      return;
    }

    const selectedTransactions = sale.transactions.filter(
      transaction =>
        this.selectedHistoryTransactionIds.has(transaction._id)
    );

    if (selectedTransactions.length === 0) {
      return;
    }

    this.historyTransactionError = '';
    this.historyTransactionSuccess = '';

    // Prevent leaving an open edit form associated with a deleted record.
    if (selectedTransactions.some(
      transaction => transaction._id === this.editingQuickSaleId
    )) {
      this.historyTransactionError =
        'Please close the open Quick Sale Details form or use its Delete Quick Sale button.';
      return;
    }

    const count = selectedTransactions.length;
    const label = count === 1 ? 'transaction' : 'transactions';

    if (!confirm(
      `Are you sure you want to permanently delete ${count} selected Quick Sale ${label}?`
    )) {
      return;
    }

    this.isSubmitting = true;

    // Track each deletion independently to handle partial failures.
    const deletionRequests = selectedTransactions.map(transaction =>
      this.quickSaleService.deleteQuickSale(transaction._id).pipe(
        map(() => ({
          id: transaction._id,
          deleted: true
        })),
        catchError(() => of({
          id: transaction._id,
          deleted: false
        }))
      )
    );

    this.subscriptions.add(
      forkJoin(deletionRequests).subscribe(results => {
        const deletedIds = new Set(
          results
            .filter(result => result.deleted)
            .map(result => result.id)
        );

        const deletedCount = deletedIds.size;
        const failedCount = results.length - deletedCount;

        // Update history using only confirmed successful deletions.
        if (this.historyItems.includes(sale)) {
          sale.transactions = sale.transactions.filter(
            transaction => !deletedIds.has(transaction._id)
          );

          sale.transactionCount = sale.transactions.length;

          sale.quantitySold = sale.transactions.reduce(
            (total, transaction) => total + transaction.quantity,
            0
          );

          sale.moneyReceived = Math.round(
            sale.transactions.reduce(
              (total, transaction) => total + transaction.lineTotal,
              0
            ) * 100
          ) / 100;

          // Remove the history group if its last transaction was deleted.
          if (sale.transactions.length === 0) {
            this.historyItems = this.historyItems.filter(
              item => item !== sale
            );
          }

          // Recalculate totals for the displayed date range.
          this.historyTotalQuantitySold = this.historyItems.reduce(
            (total, item) => total + item.quantitySold,
            0
          );

          this.historyTotalReceived = Math.round(
            this.historyItems.reduce(
              (total, item) => total + item.moneyReceived,
              0
            ) * 100
          ) / 100;
        }

        this.isSubmitting = false;

        if (this.selectedHistoryGroup === sale) {
          // Clear selections and expansion state for deleted records.
          deletedIds.forEach(id => {
            this.selectedHistoryTransactionIds.delete(id);
            this.expandedHistoryTransactionIds.delete(id);
          });

          if (sale.transactions.length === 0) {
            this.closeHistoryTransactionPicker();

            this.successMessage =
              `${deletedCount} Quick Sale transaction(s) deleted successfully.`;
          } else {
            if (deletedCount > 0) {
              this.historyTransactionSuccess =
                `${deletedCount} Quick Sale transaction(s) deleted successfully.`;
            }

            if (failedCount > 0) {
              this.historyTransactionError =
                `Deletion could not be confirmed for ${failedCount} transaction(s). Refresh history before retrying.`;
            }
          }
        }

        // Refresh yearly totals from the database.
        if (deletedCount > 0) {
          this.loadYearlyTotals(true);
        }
      })
    );
  }

  // Close the transaction table and discard its temporary entry.
  closeHistoryTransactionPicker(): void {
    this.expandedHistoryTransactionIds.clear();
    this.selectedHistoryTransactionIds.clear();
    this.selectedHistoryGroup = null;
    this.newHistoryTransaction = null;
    this.historyTransactionError = '';
    this.historyTransactionSuccess = '';
  }

  // Display the individual transactions for a grouped Quick Sales history entry.
  editHistorySale(sale: QuickSaleHistoryItem): void {
    if (this.isSubmitting) {
      return;
    }
    if (!sale.transactions?.length) {
      this.historyErrorMessage =
        'Individual transactions are unavailable. Please reload Quick Sales History.';
      return;
    }
    this.cancelHistoryTransaction();
    this.expandedHistoryTransactionIds.clear();
    this.selectedHistoryTransactionIds.clear();

    this.selectedHistoryGroup =
      this.selectedHistoryGroup === sale ? null : sale;
    if (this.selectedHistoryGroup) {
      this.expandAllHistoryTransactions(sale);
      requestAnimationFrame(() => {
        if (this.selectedHistoryGroup !== sale) {
          return;
        }

        const visiblePicker = this.historyTransactionPickers.find(
          picker => picker.nativeElement.getClientRects().length > 0
        );

        visiblePicker?.nativeElement.scrollIntoView({
          behavior: 'smooth',
          block: 'start'
        });
      });
    }
  }

  // Navigate to the dedicated form for the selected transaction.
  openQuickSaleEdit(id: string): void {
    // Choose the edit form based on screen width, not history layout.
    const inline = window.matchMedia('(min-width: 768px)').matches;
    this.closeHistoryTransactionPicker();

    this.router.navigate(['/quick-sale'], {
      queryParams: inline
        ? { view: 'history', inline: '1', editId: id }
        : { editId: id }
    });
  }

  // Navigate from the entry form to Quick Sales history.
  showPastQuickSales(): void {
    if (this.isLoadingBusinessTimeZone || !this.businessTimeZone) {
      this.errorMessage = 'The business time zone is not available yet.';
      return;
    }

    this.router.navigate(['/quick-sale'], {
      queryParams: { view: 'history' }
    });
  }

  // Delete the selected Quick Sale after user confirmation.
  deleteSelectedQuickSale(): void {
    const id = this.editingQuickSaleId;

    if (!id || !this.editLoaded || this.isSubmitting) {
      return;
    }

    if (!confirm('Are you sure you want to delete this Quick Sale?')) {
      return;
    }

    this.errorMessage = '';
    this.successMessage = '';
    this.isSubmitting = true;

    this.subscriptions.add(
      this.quickSaleService.deleteQuickSale(id).subscribe({
        next: (response) => {
          this.isSubmitting = false;

          if (this.editingQuickSaleId === id) {
            this.successMessage = response.message;
            this.resetForm();

            this.router.navigate(['/quick-sale'], {
              queryParams: { view: 'history' }
            });
          }
        },
        error: (error) => {
          this.isSubmitting = false;

          if (this.editingQuickSaleId === id) {
            this.errorMessage =
              error?.error?.message ||
              'Failed to delete Quick Sale.';
          }
        }
      })
    );
  }

  // Discard unsaved Quick Sale input and return to history.
  cancelQuickSale(): void {
    if (this.isSubmitting) {
      return;
    }

    this.resetForm();

    if (this.businessTimeZone) {
      this.errorMessage = '';
    }

    this.successMessage = '';

    this.router.navigate(['/quick-sale'], {
      queryParams: { view: 'history' }
    });
  }

  // Open a blank Quick Sale form beneath the desktop history.
  showInlineQuickSale(): void {
    this.router.navigate(['/quick-sale'], {
      queryParams: {
        view: 'history',
        inline: '1'
      }
    });
  }

  // Open the dedicated form for the current inline transaction.
  openDedicatedQuickSaleForm(): void {
    if (this.editingQuickSaleId !== null) {
      this.router.navigate(['/quick-sale'], {
        queryParams: {
          editId: this.editingQuickSaleId
        }
      });
    } else {
      this.showNewQuickSale();
    }
  }

  // Move the current Quick Sale form beneath the history
  // while retaining the existing unsaved form values.
  openInlineQuickSaleForm(): void {
    this.router.navigate(['/quick-sale'], {
      queryParams: {
        view: 'history',
        inline: '1',
        editId: this.editingQuickSaleId
      }
    });
  }

  // Navigate back to the Quick Sale entry form.
  showNewQuickSale(): void {
    this.router.navigate(['/quick-sale']);
  }

  // Reset the history dates to the current month.
  resetHistoryToCurrentMonth(): void {
    const today = this.getTodayInputValue();

    if (!today) {
      return;
    }

    this.historyStartDate = `${today.substring(0, 7)}-01`;
    this.historyEndDate = today;

    this.loadQuickSaleHistory();
  }

  // Retrieve Quick Sales for the selected date range.
  loadQuickSaleHistory(): void {
    this.historyErrorMessage = '';

    if (
      !this.isValidDate(this.historyStartDate) ||
      !this.isValidDate(this.historyEndDate)
    ) {
      this.historyErrorMessage =
        'Please select a valid start and end date.';
      return;
    }

    // Prevent selecting future dates using the business owner's time zone.
    const today = this.getTodayInputValue();

    if (!today) {
      this.historyErrorMessage =
        'The business time zone is unavailable.';
      return;
    }

    if (
      this.historyStartDate > today ||
      this.historyEndDate > today
    ) {
      this.historyErrorMessage =
        'Start Date and End Date cannot be in the future.';
      return;
    }

    if (this.historyStartDate > this.historyEndDate) {
      this.historyErrorMessage =
        'Start date must be on or before end date.';
      return;
    }

    this.isLoadingHistory = true;

    // Clear results so an old date range isn't shown as current.
    this.closeHistoryTransactionPicker();
    this.historyItems = [];
    this.historyTotalReceived = 0;
    this.historyTotalQuantitySold = 0;

    const requestedStartDate = this.historyStartDate;
    const requestedEndDate = this.historyEndDate;

    this.quickSaleService.getQuickSaleHistory(
      requestedStartDate,
      requestedEndDate
    ).subscribe({
      next: (response) => {
        this.historyItems = response.sales;
        this.historyTotalReceived = response.totalReceived;
        this.historyTotalQuantitySold = response.totalQuantitySold;

        this.appliedHistoryStartDate = requestedStartDate;
        this.appliedHistoryEndDate = requestedEndDate;

        this.isLoadingHistory = false;
      },
      error: (error) => {
        this.historyErrorMessage =
          error?.error?.message ||
          'Failed to load Past Quick Sales.';

        this.isLoadingHistory = false;
      }
    });
  }

  // Retrieve yearly totals independent of the selected date range.
  loadYearlyTotals(preserveSelectedYear = false): void {
    this.isLoadingYearlyTotals = true;

    this.quickSaleService.getQuickSaleYearlyTotals().subscribe({
      next: (response) => {
        this.yearlyTotals = response.yearlyTotals;

        // Default to the latest year unless retaining a valid selection.
        if (
          !preserveSelectedYear ||
          !this.yearlyTotals.some(
            item => item.year === Number(this.selectedYear)
          )
        ) {
         this.selectedYear = response.latestYear;
        }

        this.isLoadingYearlyTotals = false;
      },
      error: () => {
        this.historyErrorMessage =
          'Failed to load Quick Sale yearly totals.';

        this.isLoadingYearlyTotals = false;
      }
    });
  }

  // Retrieve the total for the year selected in the dropdown.
  get selectedYearTotal(): number {
    const yearlyTotal = this.yearlyTotals.find(
      item => item.year === Number(this.selectedYear)
    );

    return yearlyTotal?.totalReceived ?? 0;
  }

  exportSpreadsheet(): void {
    let startDate: string;
    let endDate: string;

    if (this.showHistory) {
      // Use the date range of the currently displayed Quick Sales.
      startDate = this.appliedHistoryStartDate;
      endDate = this.appliedHistoryEndDate;

      if (!startDate || !endDate || this.isLoadingHistory) {
        this.historyErrorMessage =
          'Please wait for the Quick Sales history to finish loading.';
        return;
      }
    } else {
      // Default to the current month from the Quick Sale entry form.
      const today = this.getTodayInputValue();

      if (!today) {
        this.errorMessage =
          'The business time zone is unavailable.';
        return;
      }

      startDate = `${today.substring(0, 7)}-01`;
      endDate = today;
    }

    this.router.navigate(['/reports'], {
      queryParams: {
        reportType: 'Quick Sales',
        startDate,
        endDate,
        source: this.showHistory ? 'quick-sale-history' : 'quick-sale'
      }
    });
  }

  resetForm(): void {
    this.quickSale = {
      datePurchased: this.getTodayInputValue(),
      productId: '',
      quantity: 1,
      unitPrice: null
    };
  }

  getTodayInputValue(): string {
    if (!this.businessTimeZone) {
      return '';
    }

    return getBusinessDate(this.businessTimeZone);
  }

  private isValidDate(value: string): boolean {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      return false;
    }

    const date = new Date(`${value}T00:00:00.000Z`);

    return (
      !Number.isNaN(date.getTime()) &&
      date.toISOString().slice(0, 10) === value
    );
  }
}