import { Component, OnInit, OnDestroy, ElementRef, ViewChild } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { ReportService, 
  SpreadsheetExportColumn, 
  SpreadsheetExportFormat, 
  SpreadsheetExportFormatPayload, 
  GoogleSpreadsheetRequest,
  GoogleWorksheet,
  GoogleWorksheetCompatibility,
  GoogleSheetsDestination,
  GoogleSavedDestination,
  GoogleSheetsConfiguration,
  GoogleSheetsConfigurationResponse 
} from '../../services/report.service';
import { AuthService } from '../../services/auth.service';
import { getBusinessDate } from '../../utils/business-date';
import { CdkDragDrop, moveItemInArray } from '@angular/cdk/drag-drop';
import { forkJoin, of, map, catchError, switchMap } from 'rxjs';

@Component({
  selector: 'app-reports',
  standalone: false,
  templateUrl: './reports.html',
  styleUrl: './reports.css',
})
export class Reports implements OnInit, OnDestroy {
  spreadsheetReady = false;
  isGenerating = false;

  reportType = 'Quick Sales + Orders & Payments';
  format = 'CSV';
  reportSource = '';

  // Default report dates
  isLoadingDefaultDates = false;
  defaultDatesError = '';

  private defaultDatesRequestId = 0;

  startDate = '';
  endDate = '';
  // Preserve the original default report dates so they
  // can be restored after the user changes either date.
  defaultStartDate = '';
  defaultEndDate = '';
  // Business owner's saved time zone.
  businessTimeZone = '';
  isLoadingBusinessTimeZone = true;

  generatedFileName = '';
  private _errorMessage = '';

  get errorMessage(): string {
    return this._errorMessage;
  }

  set errorMessage(message: string) {
    this._errorMessage = message;

    if (message) {
      this.scrollToExportWarning('csvExportWarning');
    }
  }




  // Google Sheets connection
  googleConnected = false;
  googleAccountEmail: string | null = null;
  isCheckingGoogleStatus = true;
  isConnectingGoogle = false;  

  googleConnectionMessage = '';
  googleConnectionError = '';

  // Google Sheets export
  isExportingGoogleSheets = false;
  includeHomeGigTimestamp = true;

  // Worksheet selection dialog.
  @ViewChild('worksheetSelectionDialog', { static: true, read: ElementRef })
  private worksheetSelectionDialog!: ElementRef<HTMLDialogElement>;

  // Preserve the export request while the user selects a worksheet.
  pendingWorksheetExportRequest: GoogleSpreadsheetRequest | null = null;

  availableWorksheets: GoogleWorksheet[] = [];
  selectedReplacementWorksheet = '';
  worksheetSelectionSpreadsheetTitle = '';

  googleSpreadsheetUrl = '';
  googleSpreadsheetTitle = '';
  // Spreadsheet title management.
  spreadsheetTitleDraft: string | null = null;
  hasSuggestedSpreadsheetTitle = false;
  isRenamingGoogleSpreadsheet = false;
  spreadsheetTitleMessage = '';
  spreadsheetTitleError = '';
  googleSpreadsheetOrderCount: number | null = null;
  googleSpreadsheetQuickSaleCount: number | null = null;
  googleSpreadsheetQuickSaleLineItemCount: number | null = null;
  exportedGoogleReportType = '';
  googleSheetsExportMessage = '';
  // Preserve chronological conflicts for user resolution.
  chronologicalConflictWarning: {
    request: GoogleSpreadsheetRequest;
    chronologyReviewId: string;
    canSortChronologically: boolean;
    chronologySortUnavailableReason: string | null;
    trackMovementHistory: boolean;
    worksheetUrl: string;
    expectedHeaders: string[];
    latestExistingDate: string;
    earliestIncomingDate: string;
    existingOutOfOrder: boolean;
    incomingBeforeExisting: boolean;
    unrecognizedExistingDateCount: number;
    unrecognizedIncomingDateCount: number;
    savedDestinationId: string | null;
    savedWorksheetName: string | null;
    includeTimestamp: boolean;
    message: string;
  } | null = null;
  // Preserve the report type mismatch for user resolution.
  worksheetReportTypeWarning: {
    request: GoogleSpreadsheetRequest;
    detectedReportType: string;
    expectedHeaders: string[];
    savedDestinationId: string | null;
    includeTimestamp: boolean;
    compatibleWorksheets: {
      title: string;
      worksheetUrl: string;
      emptyWorksheet: boolean;
    }[];
    expandedWorksheetInfo: string;
    selectedWorksheet: string;
    isSearching: boolean;
    searchComplete: boolean;
    message: string;
  } | null = null;
  // Preserve compatibility details from the last attempted export.
  worksheetCompatibilityWarning: {
    request: GoogleSpreadsheetRequest;
    details: GoogleWorksheetCompatibility;
    worksheetName: string;
    spreadsheetUrl: string;
    reportType: string;
    timestampChoice: 'add' | 'omit' | null;
    timestampChoiceError: string;
  } | null = null;
  compatibilityResolutionMessage = ''; 
  compatibleDestinationOptions: {
  id: string;
  worksheetName: string;
  spreadsheetTitle: string;
  emptyWorksheet: boolean;
  }[] = [];

  isCheckingCompatibleDestinations = false;
  compatibleDestinationSearchComplete = false; 
  private _googleSheetsExportError = '';
  // Preserve a blocked export containing potential duplicates.
  duplicateExportWarning: {
    request: GoogleSpreadsheetRequest;
    matchingRowCount: number;
    totalRowCount: number;
    duplicateReviewId: string;
    timestampChoiceRequired: boolean;
    timestampChoice: 'add' | 'omit' | null;
    timestampChoiceError: string;
    headers: string[];
    columnKeys: string[];
    duplicateRows: {
      rowIndex: number;
      values: (string | number | boolean | null)[];
      append: boolean;
      expanded: boolean;
    }[];
  } | null = null;

  private duplicateReviewObserver?: ResizeObserver;

  // Switch the duplicate table to vertical text
  // when its natural horizontal width exceeds the available space.
  @ViewChild('duplicateReviewTableContainer')
  set duplicateReviewTableContainer(
    reference: ElementRef<HTMLDivElement> | undefined
  ) {
    this.duplicateReviewObserver?.disconnect();

    if (!reference) {
      return;
    }

    const container = reference.nativeElement;
    let previousWidth = -1;

    this.duplicateReviewObserver = new ResizeObserver(
      ([entry]) => {

        const width = entry.contentRect.width;

        if (width === previousWidth) {
          return;
        }

        previousWidth = width;

        // The desktop table is hidden in mobile view.
        if (width === 0) {
          return;
        }

        // Measure the natural horizontal table width.
        container.classList.remove('duplicate-table-vertical');

        const table = container.querySelector('table');

        if (
          table &&
          table.getBoundingClientRect().width >
            container.clientWidth + 1
        ) {
          container.classList.add('duplicate-table-vertical');
        }
      }
    );

    this.duplicateReviewObserver.observe(container);
  }

  get googleSheetsExportError(): string {
    return this._googleSheetsExportError;
  }

  set googleSheetsExportError(message: string) {
    this._googleSheetsExportError = message;

    if (message) {
      this.scrollToExportWarning('googleSheetsExportWarning');
    }
  }


  // Saved spreadsheet export formats
  savedFormats: SpreadsheetExportFormat[] = [];

  originalQuickSaleColumns: SpreadsheetExportColumn[] = [];
  originalOrderColumns: SpreadsheetExportColumn[] = [];
  originalCombinedColumns: SpreadsheetExportColumn[] = [];

  quickSaleColumns: SpreadsheetExportColumn[] = [];
  orderColumns: SpreadsheetExportColumn[] = [];
  combinedColumns: SpreadsheetExportColumn[] = [];
  

  defaultFormatIds: Record<string, string | null> = {};

  selectedFormatId = 'original';
  formatName = 'Factory Setting';

  isLoadingExportFormats = false;
  isSavingFormat = false;
  isRestoringOriginal = false;
  isDeletingFormat = false;

  isCreatingNewFormat = false;
  formatHasUnsavedChanges = false;

  // Spreadsheet format editor visibility.
  isFormatEditorOpen = false;

  private formatIdBeforeEditing = 'original';

  formatMessage = '';
  formatError = '';

  // Google Sheets destination
  sheetDestination: GoogleSheetsDestination = 'new';

  // Saved Google Sheets configuration
  defaultDestination: GoogleSheetsDestination = 'new';

  savedDestinations: GoogleSavedDestination[] = [];

  defaultSavedDestinationId: string | null = null;
  selectedSavedDestinationId: string | null = null;

  // Control the saved destination dropdown and information box.
  isSavedDestinationDropdownOpen = false;
  showSavedDestinationDetails = false;

  // Identify which saved destination URL is expanded in the dropdown.
  expandedSavedDestinationUrlId: string | null = null;

  isLoadingGoogleSheetsConfiguration = true;
  isUpdatingGoogleSheetsConfiguration = false;
  googleSheetsConfigurationLoaded = false;

  // Saved destination editor
  isDestinationEditorOpen = false;
  isCreatingNewDestination = false;

  editingDestinationId: string | null = null;
  pendingDeleteDestinationId: string | null = null;

  destinationUrlInput = '';
  destinationWorksheetInput = '';

  // Configuration feedback
  destinationMessage = '';
  destinationError = '';

  private csvBlob: Blob | null = null;

  constructor(private reportService: ReportService,  private route: ActivatedRoute, private router: Router, private authService: AuthService) {}

  ngOnInit(): void {
    // Check whether Google authorization just completed.
    const connectionResult =
      this.route.snapshot.queryParamMap.get('googleConnection');

    if (connectionResult) {
      this.handleGoogleCallbackResult(connectionResult);

      // Remove the callback result from the browser URL.
      this.router.navigate([], {
        relativeTo: this.route,
        queryParams: { googleConnection: null },
        queryParamsHandling: 'merge',
        replaceUrl: true
      });
    }
    // Retrieve the business time zone before initializing report selections.
    this.loadBusinessTimeZone();

    // Retrieve the current Google connection status.
    this.loadGoogleConnectionStatus();

    // Retrieve the saved Google Sheets destinations and preferences.
    this.loadGoogleSheetsConfiguration();
    this.loadSpreadsheetExportFormats();
  }

  // Retrieve the business owner's saved time zone.
  loadBusinessTimeZone(): void {
    this.isLoadingBusinessTimeZone = true;

    this.authService.getCurrentUser().subscribe({
      next: (response) => {
        this.businessTimeZone = response.user.timeZone;

        if (!this.businessTimeZone) {
          this.defaultDatesError =
            'The business time zone is unavailable.';

          this.isLoadingBusinessTimeZone = false;
          return;
        }

        this.initializeReportSelections();
        this.selectDefaultFormatForReportType();

        this.isLoadingBusinessTimeZone = false;
      },
      error: () => {
        this.defaultDatesError =
          'Failed to retrieve the business time zone.';

        this.isLoadingBusinessTimeZone = false;
      }
    });
  }

  // Preserve the original dates for the current report selection.
  private rememberDefaultReportDates(): void {
    this.defaultStartDate = this.startDate;
    this.defaultEndDate = this.endDate;
  }

  private initializeReportSelections(): void {
    const params = this.route.snapshot.queryParamMap;

    const requestedReportType = params.get('reportType');
    const requestedSource = params.get('source');
    const requestedStartDate = params.get('startDate');
    const requestedEndDate = params.get('endDate');

    const validReportTypes = [
      "Quick Sales",
      "Orders & Payments",
      "Quick Sales + Orders & Payments"
    ];

    // Set the report type based on the page the user came from.
    if (
      requestedReportType &&
      validReportTypes.includes(requestedReportType)
    ) {
      this.reportType = requestedReportType;
    }

    this.reportSource = requestedSource || '';

    // Use the provided dates when navigating from Quick Sales.
    if (
      requestedStartDate &&
      this.isValidDateInput(requestedStartDate)
    ) {
      this.startDate = requestedStartDate;
    }

    if (
      requestedEndDate &&
      this.isValidDateInput(requestedEndDate)
    ) {
      this.endDate = requestedEndDate;
    }

    // Dates supplied by Quick Sale navigation take priority.
    if (this.startDate && this.endDate) {
      this.rememberDefaultReportDates();
      return;
    }

    // If entering from the Quick Sale form, use the current month.
    if (this.reportSource === 'quick-sale') {
      const today = this.getTodayInputValue();

      this.startDate = `${today.substring(0, 7)}-01`;
      this.endDate = today;
      this.rememberDefaultReportDates();
      return;
    }

    // Otherwise, retrieve the first recorded entry from MongoDB.
    this.loadDefaultDates();
  }

  loadDefaultDates(): void {
    const requestId = ++this.defaultDatesRequestId;

    this.isLoadingDefaultDates = true;
    this.defaultDatesError = '';
    // Clear defaults associated with the previous report selection.
    this.defaultStartDate = '';
    this.defaultEndDate = '';

    this.reportService.getReportDefaultDates(this.reportType).subscribe({
      next: (response) => {
        // Ignore an outdated request.
        if (requestId !== this.defaultDatesRequestId) {
          return;
        }

        // Use the default dates returned by the backend.
        this.startDate = response.startDate;
        this.endDate = response.endDate;
        this.rememberDefaultReportDates();

        this.isLoadingDefaultDates = false;
      },
      error: () => {
        if (requestId !== this.defaultDatesRequestId) {
          return;
        }

        this.defaultDatesError =
          'Unable to retrieve the default report dates. Please select the dates manually.';

        this.isLoadingDefaultDates = false;
      }
    });
  }

  onReportTypeChange(): void {
    this.clearFormatMessages();  
    this.invalidateGeneratedSpreadsheet();
    // The report type has changed, so use its own default dates.
    this.reportSource = '';
    this.startDate = '';
    this.endDate = '';

    this.loadDefaultDates();
    this.selectDefaultFormatForReportType();
  }

  get startDateDefaultDescription(): string {
    if (this.reportType === 'Quick Sales') {
      if (this.reportSource === 'quick-sale-history') {
        return 'applied Quick Sales date';
      }

      if (this.reportSource === 'quick-sale') {
        return 'current month';
      }
    }

    return 'first entry';
  }

  get endDateDefaultDescription(): string {
    if (this.reportType === 'Quick Sales') {
      if (this.reportSource === 'quick-sale-history') {
        return 'applied Quick Sales date';
      }

      if (this.reportSource === 'quick-sale') {
        return 'current month';
      }
    }

    return 'today';
  }

  get googleSpreadsheetExportCountText(): string {
    const orders = this.googleSpreadsheetOrderCount ?? 0;
    const salesLineItems = this.googleSpreadsheetQuickSaleLineItemCount ?? 0;

    const salesText =
      `${salesLineItems} sales line ` +
      `${salesLineItems === 1 ? 'item' : 'items'}`;

    if (this.exportedGoogleReportType === 'Quick Sales') {
      return `${salesText} exported.`;
    }

    if (
      this.exportedGoogleReportType ===
      'Quick Sales + Orders & Payments'
    ) {
      return `${orders} ${orders === 1 ? 'order' : 'orders'} & ` +
            `${salesText} exported.`;
    }

    return `${orders} ${orders === 1 ? 'order' : 'orders'} exported.`;
  }
  
  get savedFormatsForReportType(): SpreadsheetExportFormat[] {
    return this.savedFormats.filter(
      format => format.reportType === this.reportType
    );
  }

  get isOriginalFormatSelected(): boolean {
    return this.selectedFormatId === 'original';
  }

  get hasSavedFormatSelected(): boolean {
    return (
      !!this.selectedFormatId &&
      this.selectedFormatId !== 'original' &&
      !this.isCreatingNewFormat
    );
  }

  get isSelectedFormatDefault(): boolean {
    if (this.isOriginalFormatSelected) {
      return !this.defaultFormatIds[this.reportType];
    }
    return (
      this.hasSavedFormatSelected &&
      this.defaultFormatIds[this.reportType] === this.selectedFormatId
    );
  }

  // Retrieve the columns for the currently selected report type.
  get activeColumns(): SpreadsheetExportColumn[] {
    if (this.reportType === 'Quick Sales') {
      return this.quickSaleColumns;
    }

    if (this.reportType === 'Orders & Payments') {
      return this.orderColumns;
    }

    return this.combinedColumns;
  }

  // Identify the column configuration currently being edited.
  get activeColumnSection():
    'quickSaleColumns' | 'orderColumns' | 'combinedColumns' {

    if (this.reportType === 'Quick Sales') {
      return 'quickSaleColumns';
    }

    if (this.reportType === 'Orders & Payments') {
      return 'orderColumns';
    }

    return 'combinedColumns';
  }

  // Retrieve the included columns in their current display order.
  get previewColumns(): SpreadsheetExportColumn[] {
    return this.activeColumns.filter(column => column.included);
  }

  // Convert a column index to a spreadsheet column letter.
  getSpreadsheetColumnLetter(index: number): string {
    let letter = '';
    let columnNumber = index + 1;

    while (columnNumber > 0) {
      const remainder = (columnNumber - 1) % 26;

      letter =
        String.fromCharCode(65 + remainder) + letter;

      columnNumber = Math.floor((columnNumber - 1) / 26);
    }

    return letter;
  }

  get canSaveFormat(): boolean {
    return (
      !!this.formatName.trim() &&
      this.activeColumns.some(column => column.included)
    );
  }

  get defaultWorksheetName(): string {
    if (this.reportType === 'Quick Sales') {
      return 'Quick Sales';
    }

    if (this.reportType === 'Quick Sales + Orders & Payments') {
      return 'Orders and Quick Sales';
    }

    return 'Orders & Payments';
  }

  // Restore the original default date for the selected field.
  returnToDefaultDate(field: 'start' | 'end'): void {
    if (field === 'start' && this.defaultStartDate) {
      this.startDate = this.defaultStartDate;
    } else if (field === 'end' && this.defaultEndDate) {
      this.endDate = this.defaultEndDate;
    } else {
      return;
    }

  this.onReportDateChange();
}

  onReportDateChange(): void {
    this.clearFormatMessages();
    this.invalidateGeneratedSpreadsheet();
    // Clear date range warnings once the date range is corrected.
    if (
      !this.startDate ||
      !this.endDate ||
      this.startDate <= this.endDate
    ) {
      const dateRangeError =
        'Start date must be on or before end date.';

      if (this.errorMessage === dateRangeError) {
        this.errorMessage = '';
      }

      if (this.googleSheetsExportError === dateRangeError) {
        this.googleSheetsExportError = '';
      }
    }
    // Clear future date warnings once the selected dates are corrected.
    const today = this.getTodayInputValue();

    if (
      today &&
      (!this.startDate || this.startDate <= today) &&
      (!this.endDate || this.endDate <= today)
    ) {
      const futureDateError =
        'Start Date and End Date cannot be in the future.';

      if (this.errorMessage === futureDateError) {
        this.errorMessage = '';
      }

      if (this.googleSheetsExportError === futureDateError) {
        this.googleSheetsExportError = '';
      }
    }
    // Ignore any pending default-date response.
    this.defaultDatesRequestId++;
    this.isLoadingDefaultDates = false;
    this.defaultDatesError = '';
  }
  // Retrieve the owner's saved Google Sheets configuration.
  loadGoogleSheetsConfiguration(): void {
    this.isLoadingGoogleSheetsConfiguration = true;
    this.googleSheetsConfigurationLoaded = false;
    this.destinationError = '';

    this.reportService.getGoogleSheetsConfiguration().subscribe({
      next: (response) => {
        this.applyGoogleSheetsConfiguration(response);

        this.sheetDestination = this.defaultDestination;

        this.selectSavedDestination(
          this.defaultSavedDestinationId
        );

        this.googleSheetsConfigurationLoaded = true;
        this.isLoadingGoogleSheetsConfiguration = false;
      },

      error: (error) => {
        this.destinationError =
          error?.error?.message ||
          'Unable to load Google Sheets configuration.';

        this.isLoadingGoogleSheetsConfiguration = false;
      }
    });
  }

  // Apply the configuration returned by the backend.
  private applyGoogleSheetsConfiguration(
    configuration: GoogleSheetsConfiguration
  ): void {
    this.defaultDestination =
      configuration.defaultDestination;

    this.defaultSavedDestinationId =
      configuration.defaultSavedDestinationId;

    this.savedDestinations =
      configuration.savedDestinations;
  }

  // Retrieve the currently selected saved Google Spreadsheet.
  get selectedSavedDestination(): GoogleSavedDestination | undefined {
    return this.savedDestinations.find(
      destination =>
        destination._id === this.selectedSavedDestinationId
    );
  }

  // Open or close the saved Google Spreadsheet dropdown.
  toggleSavedDestinationDropdown(): void {
    if (
      this.areDestinationControlsDisabled ||
      this.isDestinationEditorOpen ||
      this.pendingDeleteDestinationId !== null
    ) {
      return;
    }

    this.isSavedDestinationDropdownOpen =
      !this.isSavedDestinationDropdownOpen;

    this.showSavedDestinationDetails = false;
    this.expandedSavedDestinationUrlId = null;
  }

  // Close the saved Google Spreadsheet dropdown.
  closeSavedDestinationDropdown(): void {
    this.isSavedDestinationDropdownOpen = false;
    this.expandedSavedDestinationUrlId = null;
  }

  // Close the dropdown when focus moves outside it.
  onSavedDestinationFocusOut(event: FocusEvent): void {
    const container = event.currentTarget as HTMLElement;
    const nextElement = event.relatedTarget as Node | null;

    if (!container.contains(nextElement)) {
      this.closeSavedDestinationDropdown();
    }
  }

  // Show or hide the full worksheet name and spreadsheet URL.
  toggleSavedDestinationDetails(): void {
    if (!this.selectedSavedDestination) {
      return;
    }

    this.showSavedDestinationDetails =
      !this.showSavedDestinationDetails;

    this.isSavedDestinationDropdownOpen = false;
  }

  // Retrieve the URL and worksheet associated with a saved destination.
  selectSavedDestination(destinationId: string | null): void {
    this.clearDestinationMessages();

    this.pendingDeleteDestinationId = null;
    this.isSavedDestinationDropdownOpen = false;
    this.showSavedDestinationDetails = false;
    const destination = this.savedDestinations.find(
      item => item._id === destinationId
    );

    this.selectedSavedDestinationId =
      destination?._id || null;
  }

  // Handle changes between New and Existing spreadsheets.
  onSheetDestinationChange(): void {
    this.clearDestinationMessages();
    this.isSavedDestinationDropdownOpen = false;
    this.showSavedDestinationDetails = false;
    this.pendingDeleteDestinationId = null;

    if (
      this.sheetDestination === 'existing' &&
      !this.selectedSavedDestinationId
    ) {
      this.selectSavedDestination(
        this.defaultSavedDestinationId
      );
    }
  }

  // Clear previous Google Sheets configuration feedback.
  private clearDestinationMessages(): void {
    this.destinationMessage = '';
    this.destinationError = '';
  }

  // Determine whether the selected export destination is already the default.
  get isCurrentDestinationDefault(): boolean {
    return this.sheetDestination === this.defaultDestination;
  }

  // Determine whether the selected saved spreadsheet is already the default.
  get isCurrentSavedDestinationDefault(): boolean {
    return (
      this.selectedSavedDestinationId !== null &&
      this.selectedSavedDestinationId ===
        this.defaultSavedDestinationId
    );
  }

  // Prevent configuration changes while another operation is processing.
  get areDestinationControlsDisabled(): boolean {
    return (
      this.isLoadingGoogleSheetsConfiguration ||
      !this.googleSheetsConfigurationLoaded ||
      this.isUpdatingGoogleSheetsConfiguration ||
      this.isExportingGoogleSheets ||
      this.isRenamingGoogleSpreadsheet ||
      this.isConnectingGoogle
    );
  }

  // Save New or Existing as the preferred export destination.
  setDestinationAsDefault(destination: GoogleSheetsDestination): void {
    this.clearDestinationMessages();

    if (
      this.areDestinationControlsDisabled ||
      this.isDestinationEditorOpen ||
      destination === this.defaultDestination ||
      this.pendingDeleteDestinationId !== null
    ) {
      return;
    }

    if (
      destination === 'existing' &&
      this.savedDestinations.length === 0
    ) {
      this.destinationError =
        'Save a Google Spreadsheet destination before setting Existing as the default.';

      return;
    }

    this.isUpdatingGoogleSheetsConfiguration = true;

    this.reportService.setDefaultDestination(
      destination
    ).subscribe({
      next: (response) => {
        this.applyGoogleSheetsConfiguration(response);

        this.destinationMessage = response.message;
        this.isUpdatingGoogleSheetsConfiguration = false;
      },

      error: (error) => {
        this.destinationError =
          error?.error?.message ||
          'Unable to update the default Google Sheets destination.';

        this.isUpdatingGoogleSheetsConfiguration = false;
      }
    });
  }

  // Save the selected spreadsheet as the preferred existing destination.
  setSavedDestinationAsDefault(): void {
    this.clearDestinationMessages();

    if (
      this.areDestinationControlsDisabled ||
      this.isDestinationEditorOpen ||
      !this.selectedSavedDestinationId ||
      this.isCurrentSavedDestinationDefault ||
      this.pendingDeleteDestinationId !== null
    ) {
      return;
    }

    this.isUpdatingGoogleSheetsConfiguration = true;

    this.reportService.setDefaultSavedDestination(
      this.selectedSavedDestinationId
    ).subscribe({
      next: (response) => {
        this.applyGoogleSheetsConfiguration(response);

        this.destinationMessage = response.message;
        this.isUpdatingGoogleSheetsConfiguration = false;
      },

      error: (error) => {
        this.destinationError =
          error?.error?.message ||
          'Unable to update the default saved spreadsheet.';

        this.isUpdatingGoogleSheetsConfiguration = false;
      }
    });
  }

  // Open the form for creating a saved Google Sheets destination.
  openNewDestination(): void {
    this.clearDestinationMessages();

    if (this.areDestinationControlsDisabled ||
        this.isDestinationEditorOpen ||
        this.pendingDeleteDestinationId !== null) {
      return;
    }

    this.isDestinationEditorOpen = true;
    this.isCreatingNewDestination = true;
    this.editingDestinationId = null;

    this.destinationUrlInput = '';
    this.destinationWorksheetInput = this.defaultWorksheetName;
  }

  // Open the form for editing the selected saved destination.
  openEditDestination(): void {
    this.clearDestinationMessages();

    if (this.areDestinationControlsDisabled ||
        this.isDestinationEditorOpen ||
        !this.selectedSavedDestinationId ||
        this.pendingDeleteDestinationId !== null) {
      return;
    }

    const destination = this.savedDestinations.find(
      item => item._id === this.selectedSavedDestinationId
    );

    if (!destination) {
      return;
    }

    this.isDestinationEditorOpen = true;
    this.isCreatingNewDestination = false;
    this.editingDestinationId = destination._id;

    this.destinationUrlInput = destination.spreadsheetUrl;
    this.destinationWorksheetInput = destination.worksheetName;
  }

  // Close the destination editor and discard unsaved changes.
  cancelDestinationEditor(): void {
    if (this.isUpdatingGoogleSheetsConfiguration) {
      return;
    }

    this.resetDestinationEditor();
    this.clearDestinationMessages();
  }

  // Reset the destination editor.
  private resetDestinationEditor(): void {
    this.isDestinationEditorOpen = false;
    this.isCreatingNewDestination = false;
    this.editingDestinationId = null;

    this.destinationUrlInput = '';
    this.destinationWorksheetInput = '';
  }

  // Determine whether the destination editor is ready to save.
  get canSaveDestination(): boolean {
    return (
      this.isDestinationEditorOpen &&
      !this.areDestinationControlsDisabled &&
      !!this.destinationUrlInput.trim() &&
      !!this.destinationWorksheetInput.trim() &&
      (
        this.isCreatingNewDestination ||
        !!this.editingDestinationId
      )
    );
  }

  // Create or update a saved Google Sheets destination.
  saveDestination(): void {
    this.clearDestinationMessages();

    if (!this.canSaveDestination) {
      return;
    }

    const payload = {
      spreadsheetUrl: this.destinationUrlInput.trim(),
      worksheetName: this.destinationWorksheetInput.trim()
    };

    const editingId = this.editingDestinationId;

    this.isUpdatingGoogleSheetsConfiguration = true;

    const request = this.isCreatingNewDestination
      ? this.reportService.createSavedDestination(payload)
      : this.reportService.updateSavedDestination(
          editingId!,
          payload
        );

    request.subscribe({
      next: (response: GoogleSheetsConfigurationResponse) => {
        this.applyGoogleSheetsConfiguration(response);

        const savedDestinationId =
          response.savedDestination?._id ||
          editingId ||
          response.defaultSavedDestinationId;

        this.selectSavedDestination(savedDestinationId);
        this.resetDestinationEditor();

        this.destinationMessage = response.message;
        this.isUpdatingGoogleSheetsConfiguration = false;
      },

      error: (error) => {
        this.destinationError =
          error?.error?.message ||
          'Unable to save Google Sheets destination.';

        this.isUpdatingGoogleSheetsConfiguration = false;
      }
    });
  }

  // Request confirmation before deleting a saved destination.
  requestDeleteDestination(): void {
    this.clearDestinationMessages();

    if (
      this.areDestinationControlsDisabled ||
      this.isDestinationEditorOpen ||
      !this.selectedSavedDestinationId
    ) {
      return;
    }

    this.pendingDeleteDestinationId =
      this.selectedSavedDestinationId;
  }

  // Cancel the deletion of a saved destination.
  cancelDeleteDestination(): void {
    if (this.isUpdatingGoogleSheetsConfiguration) {
      return;
    }

    this.pendingDeleteDestinationId = null;
    this.clearDestinationMessages();
  }

  // Delete the saved destination after user confirmation.
  confirmDeleteDestination(): void {
    this.clearDestinationMessages();

    if (
      this.areDestinationControlsDisabled ||
      this.isDestinationEditorOpen ||
      !this.pendingDeleteDestinationId ||
      this.pendingDeleteDestinationId !==
        this.selectedSavedDestinationId
    ) {
      return;
    }

    const destinationId = this.pendingDeleteDestinationId;

    this.isUpdatingGoogleSheetsConfiguration = true;

    this.reportService.deleteSavedDestination(
      destinationId
    ).subscribe({
      next: (response: GoogleSheetsConfigurationResponse) => {
        this.applyGoogleSheetsConfiguration(response);

        this.pendingDeleteDestinationId = null;

        this.selectSavedDestination(
          this.defaultSavedDestinationId
        );

        // Switch to New if no saved destinations remain.
        if (this.savedDestinations.length === 0) {
          this.sheetDestination = 'new';
        }

        this.destinationMessage = response.message;
        this.isUpdatingGoogleSheetsConfiguration = false;
      },

      error: (error) => {
        this.destinationError =
          error?.error?.message ||
          'Unable to delete the saved Google Sheets destination.';

        this.isUpdatingGoogleSheetsConfiguration = false;
      }
    });
  }

  loadGoogleConnectionStatus(): void {
    this.isCheckingGoogleStatus = true;

    this.reportService.getGoogleConnectionStatus().subscribe({
      next: (response) => {
        this.googleConnected = response.connected;
        this.googleAccountEmail = response.connected
          ? (response.googleAccountEmail ?? null)
          : null;
        this.isCheckingGoogleStatus = false;
      },
      error: () => {
        this.googleAccountEmail = null;

        this.googleConnectionError =
          'Unable to check Google account connection status.';

        this.isCheckingGoogleStatus = false;
      }
    });
  }

  // Build the Google Sheets home URL using the connected
  // Google account email when available.
  get googleSheetsHomeUrl(): string {
    const url = new URL('https://docs.google.com/spreadsheets/');

    if (this.googleAccountEmail) {
      url.searchParams.set('authuser', this.googleAccountEmail);
    }

    return url.toString();
  }

  connectGoogleAccount(): void {
    this.clearFormatMessages();
    this.isConnectingGoogle = true;
    this.googleConnectionMessage = '';
    this.googleConnectionError = '';

    this.reportService.connectGoogleAccount().subscribe({
      next: (response) => {
        if (!response.authorizationUrl) {
          this.googleConnectionError =
            'Google authorization URL was not received.';

          this.isConnectingGoogle = false;
          return;
        }

        // Redirect the user to Google's authorization page.
        window.location.assign(response.authorizationUrl);
      },
      error: (error) => {
        this.googleConnectionError =
          error?.error?.message ||
          'Unable to connect your Google account.';

        this.isConnectingGoogle = false;
      }
    });
  }

  private handleGoogleCallbackResult(result: string): void {
    switch (result) {
      case 'connected':
        this.googleConnectionMessage =
          'Google account connected successfully.';
        break;

      case 'cancelled':
        this.googleConnectionMessage =
          'Google authorization was cancelled.';
        break;

      case 'error':
        this.googleConnectionError =
          'Google account connection could not be completed. Please try again.';
        break;

      default:
        this.googleConnectionError =
          'An unexpected Google authorization result was received.';
    }
  }

  // Retrieve all saved formats from MongoDB.
  loadSpreadsheetExportFormats(selectFormatId?: string): void {
    this.isLoadingExportFormats = true;
    this.formatError = '';

    this.reportService.getSpreadsheetExportFormats().subscribe({
      next: (response) => {
        this.savedFormats = response.savedFormats || [];
        this.defaultFormatIds = response.defaultFormatIds || {};

        this.originalQuickSaleColumns =
          response.originalColumns.quickSaleColumns.map(column => ({
            ...column,
            included: true
          }));

        this.originalOrderColumns =
          response.originalColumns.orderColumns.map(column => ({
            ...column,
            included: true
          }));

          this.originalCombinedColumns =
            response.originalColumns.combinedColumns.map(column => ({
              ...column,
              included: true
            }));

        this.isLoadingExportFormats = false;

        if (selectFormatId !== undefined) {
          this.onSavedFormatChange(selectFormatId);
        } else {
          this.selectDefaultFormatForReportType();
        }
      },

      error: (error) => {
        this.isLoadingExportFormats = false;

        this.formatError =
          error?.error?.message ||
          'Unable to retrieve saved spreadsheet formats.';
      }
    });
  }

  // Select the default format for the current report type.
  selectDefaultFormatForReportType(): void {
    const defaultId = this.defaultFormatIds[this.reportType];

    if (
      defaultId &&
      this.savedFormats.some(format => format._id === defaultId)
    ) {
      this.onSavedFormatChange(defaultId);
    } else {
      this.selectOriginalFormat();
    }
  }

  // Set the currently selected spreadsheet format as the default.
  setSelectedFormatAsDefault(): void {
    if (
      this.isSelectedFormatDefault ||
      this.formatHasUnsavedChanges ||
      !this.selectedFormatId ||
      this.isLoadingExportFormats ||
      this.isSavingFormat ||
      this.isRestoringOriginal
    ) {
      return;
    }

    if (this.isOriginalFormatSelected) {
      this.restoreOriginalSpreadsheetExportFormat();
      return;
    }

    this.saveSpreadsheetExportFormat(true);
  }

  // Restore the original Home Gig columns in the editor.
  selectOriginalFormat(): void {
    this.invalidateGeneratedSpreadsheet();
    this.selectedFormatId = 'original';
    this.formatName = 'Factory Setting';

    this.isCreatingNewFormat = false;
    this.formatHasUnsavedChanges = false;

    this.quickSaleColumns = this.originalQuickSaleColumns.map(
      column => ({ ...column })
    );

    this.orderColumns = this.originalOrderColumns.map(
      column => ({ ...column })
    );

    this.combinedColumns = this.originalCombinedColumns.map(
      column => ({ ...column })
    );
  }

  // Load a selected saved format into the editor.
  onSavedFormatChange(formatId: string): void {
    this.invalidateGeneratedSpreadsheet();
    if (formatId === 'original') {
      this.selectOriginalFormat();
      return;
    }

    const selectedFormat = this.savedFormats.find(
      format => format._id === formatId
    );

    if (!selectedFormat) {
      this.selectOriginalFormat();
      return;
    }

    this.selectedFormatId = selectedFormat._id;
    this.formatName = selectedFormat.formatName;

    this.isCreatingNewFormat = false;
    this.formatHasUnsavedChanges = false;

    this.quickSaleColumns = selectedFormat.quickSaleColumns.map(
      column => ({ ...column })
    );

    this.orderColumns = selectedFormat.orderColumns.map(
      column => ({ ...column })
    );

    this.combinedColumns = (selectedFormat.combinedColumns || []).map(
      column => ({ ...column })
    );

    // Allow older combined formats to be updated using the new unified columns.
    if (
      this.reportType === 'Quick Sales + Orders & Payments' &&
      this.combinedColumns.length === 0
    ) {
      this.combinedColumns = this.originalCombinedColumns.map(
        column => ({ ...column })
      );

      this.formatHasUnsavedChanges = true;
    }
  }

  // Start creating another custom format.
  startNewFormat(): void {
    this.invalidateGeneratedSpreadsheet();
    this.formatIdBeforeEditing = this.selectedFormatId;
    this.isFormatEditorOpen = true;
    this.selectedFormatId = '';
    this.formatName = '';

    this.isCreatingNewFormat = true;
    this.formatHasUnsavedChanges = true;

    this.formatMessage = '';
    this.formatError = '';

    this.quickSaleColumns = this.originalQuickSaleColumns.map(
      column => ({ ...column })
    );

    this.orderColumns = this.originalOrderColumns.map(
      column => ({ ...column })
    );

    this.combinedColumns = this.originalCombinedColumns.map(
      column => ({ ...column })
    );
  }

  // Open the editor for the selected saved format.
  editSelectedFormat(): void {
    this.clearFormatMessages();
    if (!this.hasSavedFormatSelected) {
      return;
    }

    this.formatIdBeforeEditing = this.selectedFormatId;
    this.isFormatEditorOpen = true;
  }

  // Cancel creating or editing a spreadsheet format.
  cancelFormatEditing(): void {
    if (
      this.formatHasUnsavedChanges &&
      !window.confirm('Discard your unsaved format changes?')
    ) {
      return;
    }

    this.onSavedFormatChange(this.formatIdBeforeEditing);

    this.isFormatEditorOpen = false;
    this.formatMessage = '';
    this.formatError = '';
  }

  // Clear messages from previous spreadsheet format actions.
  clearFormatMessages(): void {
    this.formatMessage = '';
    this.formatError = '';
  }

  // Mark changes made to the format editor.
  markFormatAsModified(): void {
    this.invalidateGeneratedSpreadsheet();
    this.formatHasUnsavedChanges = true;
    this.formatMessage = '';
  }

  // Move a column up or down in the selected section.
  moveColumn(
    section: 'quickSaleColumns' | 'orderColumns' | 'combinedColumns',
    index: number,
    direction: number
  ): void {
    const columns = this[section];

    const newIndex = index + direction;

    if (newIndex < 0 || newIndex >= columns.length) {
      return;
    }

    [columns[index], columns[newIndex]] =
      [columns[newIndex], columns[index]];

    this.markFormatAsModified();
  }

  // Reorder spreadsheet columns using drag and drop.
  dropColumn(event: CdkDragDrop<SpreadsheetExportColumn[]>): void {
    if (
      !event.isPointerOverContainer ||
      event.previousIndex === event.currentIndex
    ) {
      return;
    }

    moveItemInArray(
      this.activeColumns,
      event.previousIndex,
      event.currentIndex
    );

    this.markFormatAsModified();
  }

  // Save a new format or update an existing one.
  saveSpreadsheetExportFormat(setAsDefault = false): void {
    if (!this.canSaveFormat) {
      this.formatError =
        'Enter a format name and include at least one column.';
      return;
    }

    const payload = {
      formatName: this.formatName.trim(),

      quickSaleColumns:
        this.reportType === 'Quick Sales'
          ? this.quickSaleColumns.map(column => ({ ...column }))
          : [],

      orderColumns:
        this.reportType === 'Orders & Payments'
          ? this.orderColumns.map(column => ({ ...column }))
         : [],

      combinedColumns:
        this.reportType === 'Quick Sales + Orders & Payments'
          ? this.combinedColumns.map(column => ({ ...column }))
          : [],

      isDefault: setAsDefault || this.isSelectedFormatDefault
    };

    this.isSavingFormat = true;
    this.formatError = '';
    this.formatMessage = '';

    const request$ = this.hasSavedFormatSelected
      ? this.reportService.updateSpreadsheetExportFormat(
          this.selectedFormatId,
          payload
        )
      : this.reportService.createSpreadsheetExportFormat({
          reportType: this.reportType,
          ...payload
        });

    request$.subscribe({
      next: (response) => {
        this.isSavingFormat = false;
        this.isCreatingNewFormat = false;
        this.isFormatEditorOpen = false;

        this.formatMessage = response.message;

        // Refresh the list and select the saved format.
        this.loadSpreadsheetExportFormats(
          response.savedFormat._id
        );
      },

      error: (error) => {
        this.isSavingFormat = false;

        this.formatError =
          error?.error?.message ||
          'Unable to save the Spreadsheet export format.';
      }
    });
  }

  // Restore the original format as the default.
  restoreOriginalSpreadsheetExportFormat(): void {
    if (
      !window.confirm(
        'Restore the original Factory Setting format as the default? Your saved custom formats will not be deleted.'
      )
    ) {
      return;
    }

    this.isRestoringOriginal = true;
    this.formatError = '';
    this.formatMessage = '';

    this.reportService
      .restoreOriginalSpreadsheetExportFormat(this.reportType)
      .subscribe({
        next: (response) => {
          this.isRestoringOriginal = false;
          this.formatMessage = response.message;

          this.loadSpreadsheetExportFormats();
        },

        error: (error) => {
          this.isRestoringOriginal = false;

          this.formatError =
            error?.error?.message ||
            'Unable to restore the original format.';
        }
      });
  }

  // Delete an individual saved format.
  deleteSelectedSpreadsheetExportFormat(): void {
    if (!this.hasSavedFormatSelected) {
      return;
    }

    if (
      !window.confirm(
        `Delete "${this.formatName}"? This cannot be undone.`
      )
    ) {
      return;
    }

    this.isDeletingFormat = true;
    this.formatError = '';
    this.formatMessage = '';

    this.reportService
      .deleteSpreadsheetExportFormat(this.selectedFormatId)
      .subscribe({
        next: (response) => {
          this.isDeletingFormat = false;
          this.formatMessage = response.message;

          this.loadSpreadsheetExportFormats();
        },

        error: (error) => {
          this.isDeletingFormat = false;

          this.formatError =
            error?.error?.message ||
            'Unable to delete the saved format.';
        }
      });
  }

    // Determine whether the Google Sheets export button
    // should be disabled.
    get isGoogleSheetsExportDisabled(): boolean {
      return (
        !this.googleConnected ||
        this.isCheckingGoogleStatus ||
        this.areDestinationControlsDisabled ||
        this.isDestinationEditorOpen ||
        this.pendingDeleteDestinationId !== null ||
        this.isLoadingBusinessTimeZone ||
        !this.businessTimeZone ||
        this.isLoadingDefaultDates ||
        this.isLoadingExportFormats ||
        this.isFormatEditorOpen ||
        this.formatHasUnsavedChanges ||
        !this.selectedFormatId ||
        (
          this.sheetDestination === 'existing' &&
          !this.selectedSavedDestination
        )
      );
    }

  exportForGoogleSheets(): void {
    this.clearFormatMessages();
    this.clearDestinationMessages();

    // Prevent exporting while the Google Sheets configuration
    // is loading or being modified.
    if (
      this.areDestinationControlsDisabled ||
      this.isDestinationEditorOpen ||
      this.pendingDeleteDestinationId !== null
    ) {
      return;
    }

    // Clear previous export results before validating a new export attempt.
    this.googleSheetsExportMessage = '';
    this.googleSheetsExportError = '';
    this.worksheetCompatibilityWarning = null;
    this.chronologicalConflictWarning = null;
    this.worksheetReportTypeWarning = null;
    this.resetCompatibilityResolution();
    this.duplicateExportWarning = null;

    this.googleSpreadsheetUrl = '';
    this.googleSpreadsheetTitle = '';
    this.spreadsheetTitleDraft = null;
    this.hasSuggestedSpreadsheetTitle = false;
    this.spreadsheetTitleMessage = '';
    this.spreadsheetTitleError = '';
    this.googleSpreadsheetOrderCount = null;
    this.googleSpreadsheetQuickSaleCount = null;
    this.googleSpreadsheetQuickSaleLineItemCount = null;
    this.exportedGoogleReportType = '';

    // Make sure the report settings have finished loading.
    if (this.isLoadingDefaultDates || this.isLoadingExportFormats) {
      this.googleSheetsExportError =
        'Please wait for the default dates to load.';
      return;
    }

    // Make sure a Google account is connected.
    if (!this.googleConnected) {
      this.googleSheetsExportError =
        'Please connect your Google account before exporting.';

      return;
    }

    // Make sure a saved export format is selected.
    if (this.formatHasUnsavedChanges || !this.selectedFormatId) {
      this.googleSheetsExportError =
        'Please save your export format before exporting.';
      return;
    }

    // Ensure the business time zone is available.
    if (this.isLoadingBusinessTimeZone || !this.businessTimeZone) {
      this.googleSheetsExportError =
        'Please wait for the business time zone to load.';
      return;
    }

    // Prevent reports from including future dates.
    const today = this.getTodayInputValue();

    if (
      (this.startDate && this.startDate > today) ||
      (this.endDate && this.endDate > today)
    ) {
      this.googleSheetsExportError =
        'Start Date and End Date cannot be in the future.';
      return;
    }

    // Validate the selected date range.
    if (
      this.startDate &&
      this.endDate &&
      this.startDate > this.endDate
    ) {
      this.googleSheetsExportError =
        'Start date must be on or before end date.';

      return;
    }

    // Retrieve the selected saved Google Spreadsheet destination.
    const destination = this.selectedSavedDestination;

    // Require a valid saved destination when exporting
    // to an existing Google Spreadsheet.
    if (
      this.sheetDestination === 'existing' &&
      (
        !destination ||
        !destination.spreadsheetUrl.trim() ||
        !destination.worksheetName.trim()
      )
    ) {
      this.destinationError =
        'Please select or create a saved Google Spreadsheet destination.';

      return;
    }

    // Begin the export after validation has passed.
    this.isExportingGoogleSheets = true;

    // Prepare the Google Sheets export request using the
    // selected saved destination from the configuration card.
    const request: GoogleSpreadsheetRequest = {
      reportType: this.reportType,
      startDate: this.startDate || null,
      endDate: this.endDate || null,
      formatId: this.selectedFormatId,
      destination: this.sheetDestination,
      timestampMode:
        this.sheetDestination === 'new' ||
        this.includeHomeGigTimestamp
          ? 'include'
          : 'omit',

      spreadsheetUrl:
        this.sheetDestination === 'existing'
          ? destination?.spreadsheetUrl.trim() || null
          : null,

      sheetName:
        this.sheetDestination === 'existing'
          ? destination?.worksheetName.trim() || null
          : null
    };

    // Verify the worksheet when exporting to an existing spreadsheet.
    if (request.destination === 'existing') {
      this.verifyDestinationWorksheet(request);
      return;
    }

    this.submitGoogleSheetsExport(request);        
  }

  // Verify that the requested worksheet exists before exporting
  // to an existing Google Spreadsheet.
  private verifyDestinationWorksheet(
    request: GoogleSpreadsheetRequest
  ): void {
    if (!request.spreadsheetUrl || !request.sheetName) {
      this.googleSheetsExportError =
        'A Google Spreadsheet URL and worksheet name are required.';

      this.isExportingGoogleSheets = false;
      return;
    }

    this.reportService.getSpreadsheetWorksheets(
      request.spreadsheetUrl
    ).subscribe({
      next: (response) => {
        const matchingWorksheet = response.worksheets.find(
          worksheet => worksheet.title === request.sheetName
        );

        // Prevent exporting to a worksheet that does not exist.
        if (!matchingWorksheet) {
          this.openWorksheetSelectionDialog(
          request,
          response.worksheets,
          response.spreadsheetTitle
        );
          return;
        }

        // Ensure the worksheet supports normal spreadsheet data.
        if (matchingWorksheet.sheetType !== 'GRID') {
          this.googleSheetsExportError =
            'The selected worksheet does not support normal spreadsheet data.';

          this.isExportingGoogleSheets = false;
          return;
        }

        // The worksheet has been verified. Continue with the export.
        this.submitGoogleSheetsExport(request);
      },

      error: (error) => {
        this.googleSheetsExportError =
          error?.error?.message ||
          'Unable to verify the selected Google Spreadsheet worksheet.';

        this.isExportingGoogleSheets = false;
      }
    });
  }

  // Open the worksheet selection dialog.
  private openWorksheetSelectionDialog(
    request: GoogleSpreadsheetRequest,
    worksheets: GoogleWorksheet[],
    spreadsheetTitle: string
  ): void {
    // Ensure the worksheet selection dialog is available.
    if (!this.worksheetSelectionDialog?.nativeElement) {
      this.googleSheetsExportError =
        'Unable to open the worksheet selection dialog.';

      this.isExportingGoogleSheets = false;
      return;
    }

    this.pendingWorksheetExportRequest = { ...request };

    this.availableWorksheets = worksheets.filter(
      worksheet => worksheet.sheetType === 'GRID'
    );

    this.worksheetSelectionSpreadsheetTitle = spreadsheetTitle;
    this.selectedReplacementWorksheet = '';

    this.worksheetSelectionDialog.nativeElement.showModal();
  }

  // Close the worksheet selection dialog and clear its information.
  private closeWorksheetSelectionDialog(): void {
    this.worksheetSelectionDialog.nativeElement.close();

    this.pendingWorksheetExportRequest = null;
    this.availableWorksheets = [];
    this.selectedReplacementWorksheet = '';
    this.worksheetSelectionSpreadsheetTitle = '';
  }

  // Cancel the pending Google Sheets export.
  cancelWorksheetSelection(event?: Event): void {
    event?.preventDefault();

    this.closeWorksheetSelectionDialog();
    this.isExportingGoogleSheets = false;
  }

  // Create the originally requested worksheet and export the report.
  createMissingWorksheet(): void {
    const request = this.pendingWorksheetExportRequest;

    if (!request) {
      return;
    }

    this.closeWorksheetSelectionDialog();

    this.submitGoogleSheetsExport({
      ...request,
      allowWorksheetCreation: true
    });
  }

  // Export to a different existing worksheet.
  exportToSelectedWorksheet(): void {
    const request = this.pendingWorksheetExportRequest;

    if (!request || !this.selectedReplacementWorksheet) {
      return;
    }

    const selectedWorksheet = this.availableWorksheets.find(
      worksheet =>
        worksheet.title === this.selectedReplacementWorksheet
    );

    if (!selectedWorksheet) {
      return;
    }

    this.closeWorksheetSelectionDialog();

    this.submitGoogleSheetsExport({
      ...request,
      sheetName: selectedWorksheet.title,
      allowWorksheetCreation: false
    });
  }

  // Ensure the warning still belongs to the current report selection.
  private canResolveWorksheetWarning(): boolean {
    const warning = this.worksheetCompatibilityWarning;

    const currentHeaders = [
      ...this.previewColumns.map(column => column.label),
      'Added by - Date Time'
    ];

    if (
      !warning ||
      warning.reportType !== this.reportType ||
      JSON.stringify(currentHeaders) !==
        JSON.stringify(warning.details.expectedHeaders) ||
      this.isFormatEditorOpen ||
      this.isSavingFormat ||
      this.isDestinationEditorOpen ||
      this.isExportingGoogleSheets
    ) {
      this.compatibilityResolutionMessage =
        'The report settings have changed. Please export again to check compatibility.';
      return false;
    }

    return true;
  }

  // Match the export format to the existing worksheet headings.
  matchWorksheetFormat(): void {

    const warning = this.worksheetCompatibilityWarning;

    if (!warning || !this.canResolveWorksheetWarning()) {
      return;
    }

    this.compatibilityResolutionMessage = '';

    const headers = warning.details.actualHeaders;
    const timestampLabel = 'Added by - Date Time';

    // Require recognizable headings and the final timestamp column.
    if (
      headers.length === 0 ||
      (headers.length === 1 && headers[0] === timestampLabel) ||
      (
        headers.includes(timestampLabel) &&
        headers[headers.length - 1] !== timestampLabel
      ) ||
      warning.details.ambiguousHeaderRow ||
      headers.some(header => typeof header !== 'string') ||
      warning.details.duplicateHeaders.length > 0 ||
      warning.details.blankHeaderColumns.length > 0 ||
      warning.details.unexpectedDataColumns.some(
        column => column > headers.length
      )
    ) {
      this.compatibilityResolutionMessage =
        'This worksheet cannot be matched automatically. Please select a different destination or review the worksheet columns.';
      return;
    }

    const worksheetHeaders =
      headers[headers.length - 1] === timestampLabel
        ? headers.slice(0, -1)
        : headers;

    const section = this.activeColumnSection;

    const originalColumns =
      section === 'quickSaleColumns'
        ? this.originalQuickSaleColumns
        : section === 'orderColumns'
          ? this.originalOrderColumns
          : this.originalCombinedColumns;

    // Collect formats belonging to the current report type.
    const candidates = [
      {
        id: 'original',
        columns: originalColumns
      },
      ...this.savedFormatsForReportType.map(format => ({
        id: format._id,
        columns: format[section] || []
      }))
    ];

    // Locate existing formats with exactly matching headings.
    const matchingFormats = candidates.filter(candidate => {
      const included = candidate.columns.filter(
        column => column.included
      );

      return (
        included.length === worksheetHeaders.length &&
        included.every(
          (column, index) =>
            column.label === worksheetHeaders[index]
        )
      );
    });

    if (matchingFormats.length > 0) {

      // Prevent ambiguous mappings between identically named fields.
      const mappings = new Set(
        matchingFormats.map(candidate =>
          JSON.stringify(
            candidate.columns
              .filter(column => column.included)
              .map(column => column.key)
          )
        )
      );

      if (mappings.size !== 1) {
        this.compatibilityResolutionMessage =
          'Multiple formats use these headings for different report fields. Please review the format manually.';
        return;
      }

      this.onSavedFormatChange(matchingFormats[0].id);
      this.cancelWorksheetCompatibilityWarning();

      this.formatMessage =
        'A matching spreadsheet format has been selected.';

      this.focusWorksheetResolutionControl('format');
      return;
    }

    // Build a new format using recognized column labels.
    const knownColumns = candidates.flatMap(
      candidate => candidate.columns
    );

    const matchedColumns: SpreadsheetExportColumn[] = [];

    for (const header of worksheetHeaders) {

      const matchingKeys = [
        ...new Set(
          knownColumns
            .filter(column => column.label === header)
            .map(column => column.key)
        )
      ];

      if (
        matchingKeys.length !== 1 ||
        !originalColumns.some(
          column => column.key === matchingKeys[0]
        ) ||
        matchedColumns.some(
          column => column.key === matchingKeys[0]
        )
      ) {
        this.compatibilityResolutionMessage =
          `The column "${header}" cannot be mapped automatically to a unique report field.`;
        return;
      }

      matchedColumns.push({
        key: matchingKeys[0],
        label: String(header),
        included: true
      });
    }

    // Preserve excluded columns in the saved format editor.
    const excludedColumns = originalColumns
      .filter(column =>
        !matchedColumns.some(
          matched => matched.key === column.key
        )
      )
      .map(column => ({
        ...column,
        included: false
      }));

    this.startNewFormat();

    this[section] = [
      ...matchedColumns,
      ...excludedColumns
    ];

    // Generate an unused name for the new format.
    let name = 'Matched Worksheet Format';
    let suffix = 2;

    while (
      this.savedFormatsForReportType.some(
        format =>
          format.formatName.toLowerCase() === name.toLowerCase()
      )
    ) {
      name = `Matched Worksheet Format ${suffix++}`;
    }

    this.formatName = name;

    this.cancelWorksheetCompatibilityWarning();

    // Save and select the generated format without making it default.
    this.saveSpreadsheetExportFormat(false);

    this.focusWorksheetResolutionControl('format');
  }

  // Find saved destinations compatible with the current format.
  findCompatibleDestinations(): void {

    const warning = this.worksheetCompatibilityWarning;

    if (
      !warning ||
      !this.canResolveWorksheetWarning() ||
      this.isCheckingCompatibleDestinations
    ) {
      return;
    }

    this.compatibilityResolutionMessage = '';
    this.compatibleDestinationOptions = [];
    this.compatibleDestinationSearchComplete = false;

    if (this.savedDestinations.length === 0) {
      this.compatibleDestinationSearchComplete = true;
      return;
    }

    this.isCheckingCompatibleDestinations = true;

    const requests = this.savedDestinations.map(destination =>
      this.reportService.getSpreadsheetWorksheets(
        destination.spreadsheetUrl,
        destination.worksheetName,
        warning.details.expectedHeaders
      ).pipe(
        map(response => ({
          destination,
          response,
          failed: false
        })),
        catchError(() => of({
          destination,
          response: null,
          failed: true
        }))
      )
    );

    forkJoin(requests).subscribe(results => {

      // Ignore results belonging to a dismissed warning.
      if (this.worksheetCompatibilityWarning !== warning) {
        return;
      }

      this.compatibleDestinationOptions = results
        .filter(result => result.response?.compatible)
        .map(result => ({
          id: result.destination._id,
          worksheetName: result.destination.worksheetName,
          spreadsheetTitle:
            result.response?.spreadsheetTitle || '',
          emptyWorksheet:
            result.response?.emptyWorksheet === true
        }));

      this.isCheckingCompatibleDestinations = false;
      this.compatibleDestinationSearchComplete = true;

      if (results.some(result => result.failed)) {
        this.compatibilityResolutionMessage =
          'Some saved destinations could not be checked. Only verified compatible destinations are listed.';
      }
    });
  }

  // Apply a verified compatible saved destination.
  useCompatibleDestination(destinationId: string): void {

    if (
      !this.canResolveWorksheetWarning() ||
      !this.compatibleDestinationOptions.some(
        destination => destination.id === destinationId
      )
    ) {
      return;
    }

    this.sheetDestination = 'existing';
    this.selectSavedDestination(destinationId);

    this.cancelWorksheetCompatibilityWarning();

    this.destinationMessage =
      'A compatible saved destination has been selected.';

    this.focusWorksheetResolutionControl('destination');
  }

  // Open the existing destination editor for a new worksheet.
  createCompatibleDestination(): void {

    const warning = this.worksheetCompatibilityWarning;

    if (
      !warning ||
      !this.canResolveWorksheetWarning() ||
      this.areDestinationControlsDisabled
    ) {
      return;
    }

    this.sheetDestination = 'existing';
    this.openNewDestination();

    if (!this.isCreatingNewDestination) {
      return;
    }

    // Start with the existing spreadsheet but require a new name.
    this.destinationUrlInput = warning.spreadsheetUrl;
    this.destinationWorksheetInput = '';

    this.cancelWorksheetCompatibilityWarning();

    setTimeout(() => {
      const input = document.getElementById(
        'destinationWorksheetInput'
      );

      input?.focus();
      input?.scrollIntoView({
        behavior: 'smooth',
        block: 'center'
      });
    }, 100);
  }

  private resetCompatibilityResolution(): void {
    this.compatibilityResolutionMessage = '';
    this.compatibleDestinationOptions = [];
    this.isCheckingCompatibleDestinations = false;
    this.compatibleDestinationSearchComplete = false;
  }

  // Return the user to the appropriate Reports configuration control.
  focusWorksheetResolutionControl(
    control: 'format' | 'destination'
  ): void {
    const elementId =
      control === 'format'
        ? 'savedFormat'
        : 'savedGoogleSpreadsheet';

    const element =
      document.getElementById(elementId) ||
      (
        control === 'destination'
          ? document.getElementById('googleSpreadsheetExisting')
          : null
      );

    if (!element) {
      return;
    }

    element.focus({ preventScroll: true });

    element.scrollIntoView({
      behavior: 'smooth',
      block: 'center',
      inline: 'nearest'
    });
  }

  // Continue a compatible export with the selected timestamp option.
  resolveTimestampWarning(mode: 'add' | 'omit' | null): void {
    const warning = this.worksheetCompatibilityWarning;

    if (
      !warning ||
      !warning.details.canUseWithoutTimestamp ||
      !this.canResolveWorksheetWarning()
    ) {
      return;
    }

    if (!mode) {
      warning.timestampChoiceError =
        'Please select whether to include the Home Gig timestamp column before continuing.';

      return;
    }

    // Ensure the report selection has not changed.
    if (
      this.sheetDestination !== 'existing' ||
      warning.request.startDate !== (this.startDate || null) ||
      warning.request.endDate !== (this.endDate || null) ||
      warning.request.formatId !== this.selectedFormatId ||
      warning.request.spreadsheetUrl !==
        this.selectedSavedDestination?.spreadsheetUrl.trim()
    ) {
      this.compatibilityResolutionMessage =
        'The report settings have changed. Please export again.';
      return;
    }

    const request: GoogleSpreadsheetRequest = {
      ...warning.request,
      timestampMode: mode
    };    

    this.cancelWorksheetCompatibilityWarning();

    this.isExportingGoogleSheets = true;

    this.submitGoogleSheetsExport(request);
  }

  // Explicitly approve an export containing potential duplicates.
  confirmDuplicateExport(mode: 'all' | 'skip' | 'selected' = 'all'): void {
    const warning = this.duplicateExportWarning;

    if (!warning || this.isExportingGoogleSheets) {
      return;
    }

    // Require a timestamp selection before approving duplicates.
    if (
      warning.timestampChoiceRequired &&
      !warning.timestampChoice
    ) {
      warning.timestampChoiceError =
        'Please select whether to include the Home Gig timestamp column before continuing.';

      return;
    }

    // Determine which potentially duplicate rows to append.
    const approvedDuplicateIndexes =
      warning.duplicateRows
        .filter(row =>
          mode === 'all' ||
          (mode === 'selected' && row.append)
        )
        .map(row => row.rowIndex);

    this.duplicateExportWarning = null;
    this.googleSheetsExportError = '';

    this.isExportingGoogleSheets = true;

    // Retry the original export without bypassing
    // worksheet compatibility checking.
    this.submitGoogleSheetsExport({
      ...warning.request,
      timestampMode:
      warning.timestampChoice ??
      warning.request.timestampMode,
      allowWorksheetCreation: false,
      duplicateReviewId: warning.duplicateReviewId,
      approvedDuplicateIndexes
    });
  }

  // Cancel the export without modifying the worksheet.
  cancelDuplicateExport(): void {
    this.duplicateExportWarning = null;
    this.googleSheetsExportError = '';
  }

  // Prevent resolving warnings using outdated report settings.
  private canResolveReportTypeWarning(): boolean {
    const warning = this.worksheetReportTypeWarning;

    if (!warning) {
      return false;
    }

    const currentHeaders = [
      ...this.previewColumns.map(column => column.label),
      'Added by - Date Time'
    ];

    if (
      this.isGoogleSheetsExportDisabled ||
      this.isExportingGoogleSheets ||
      this.sheetDestination !== 'existing' ||
      warning.request.reportType !== this.reportType ||
      warning.request.formatId !== this.selectedFormatId ||
      warning.request.startDate !== (this.startDate || null) ||
      warning.request.endDate !== (this.endDate || null) ||
      warning.savedDestinationId !== this.selectedSavedDestinationId ||
      warning.request.spreadsheetUrl !==
        this.selectedSavedDestination?.spreadsheetUrl.trim() ||
      warning.includeTimestamp !== this.includeHomeGigTimestamp ||
      JSON.stringify(warning.expectedHeaders) !==
        JSON.stringify(currentHeaders)
    ) {
      warning.message =
        'The report settings have changed. Please export again.';
      return false;
    }

    return true;
  }

  // Cancel the chronological conflict without modifying the worksheet.
  cancelChronologicalConflict(): void {
    this.chronologicalConflictWarning = null;
    this.googleSheetsExportError = '';
  }

  // Return the user to the report date settings.
  reviewChronologyDates(): void {
    this.cancelChronologicalConflict();

    const control = document.getElementById('startDate');

    control?.focus({ preventScroll: true });
    control?.scrollIntoView({
      behavior: 'smooth',
      block: 'center'
    });
  }

  // Approve appending or chronologically arranging records
  // after reviewing the chronological conflict.
  confirmChronologicalConflict(sortChronologically = false): void {
    const warning = this.chronologicalConflictWarning;
    // Do not permit automatic sorting when the backend
    // has determined that the worksheet cannot be safely sorted.
    if (
      sortChronologically &&
      warning &&
      !warning.canSortChronologically
    ) {
      return;
    }

    if (!warning || this.isExportingGoogleSheets) {
      return;
    }

    const currentHeaders = [
      ...this.previewColumns.map(column => column.label),
      'Added by - Date Time'
    ];

    // Require a fresh export if the report settings have changed.
    if (
      this.isGoogleSheetsExportDisabled ||
      this.sheetDestination !== 'existing' ||
      warning.request.reportType !== this.reportType ||
      warning.request.formatId !== this.selectedFormatId ||
      warning.request.startDate !== (this.startDate || null) ||
      warning.request.endDate !== (this.endDate || null) ||
      warning.savedDestinationId !== this.selectedSavedDestinationId ||
      warning.savedWorksheetName !==
        (this.selectedSavedDestination?.worksheetName.trim() ?? null) ||
      warning.request.spreadsheetUrl !==
        this.selectedSavedDestination?.spreadsheetUrl.trim() ||
      warning.includeTimestamp !== this.includeHomeGigTimestamp ||
      JSON.stringify(warning.expectedHeaders) !==
        JSON.stringify(currentHeaders)
    ) {
      warning.message =
        'The report settings have changed. Please export again.';
      return;
    }

    // Preserve all previous duplicate and timestamp approvals.
    const request: GoogleSpreadsheetRequest = {
      ...warning.request,
      chronologyReviewId: warning.chronologyReviewId,
      sortChronologically,
      trackMovementHistory:
        sortChronologically && warning.trackMovementHistory
    };

    this.cancelChronologicalConflict();

    this.isExportingGoogleSheets = true;

    this.submitGoogleSheetsExport(request);
  }

  // Dismiss the report type mismatch without exporting.
  cancelReportTypeWarning(): void {
    this.worksheetReportTypeWarning = null;
    this.googleSheetsExportError = '';
  }

  // Change the report selection to match the destination worksheet.
  matchWorksheetReportType(): void {
    const warning = this.worksheetReportTypeWarning;

    if (!warning || !this.canResolveReportTypeWarning()) {
      return;
    }

    const detectedReportType = warning.detectedReportType;

    this.cancelReportTypeWarning();

    this.reportType = detectedReportType;
    this.onReportTypeChange();

    const control = document.getElementById('reportType');

    control?.focus({ preventScroll: true });
    control?.scrollIntoView({
      behavior: 'smooth',
      block: 'center'
    });
  }

  // Continue with the current report type and normal compatibility checks.
  ignoreWorksheetReportTypeMismatch(): void {
    const warning = this.worksheetReportTypeWarning;

    if (!warning || !this.canResolveReportTypeWarning()) {
      return;
    }

    const request: GoogleSpreadsheetRequest = {
      ...warning.request,
      ignoreReportTypeMismatch: true
    };

    this.cancelReportTypeWarning();

    this.isExportingGoogleSheets = true;

    this.submitGoogleSheetsExport(request);
  }

  // Find other worksheets compatible with the selected spreadsheet format.
  findCompatibleWorksheets(): void {
    const warning = this.worksheetReportTypeWarning;

    if (
      !warning ||
      !this.canResolveReportTypeWarning() ||
      warning.isSearching
    ) {
      return;
    }

    const spreadsheetUrl = warning.request.spreadsheetUrl;

    if (!spreadsheetUrl) {
      return;
    }

    warning.isSearching = true;
    warning.searchComplete = false;
    warning.compatibleWorksheets = [];
    warning.expandedWorksheetInfo = '';
    warning.selectedWorksheet = '';
    warning.message = '';

    this.reportService.getSpreadsheetWorksheets(spreadsheetUrl)
      .pipe(
        switchMap(response => {
          const worksheets = response.worksheets.filter(
            worksheet =>
              worksheet.sheetType === 'GRID' &&
              worksheet.title !== warning.request.sheetName
          );

          if (worksheets.length === 0) {
            return of([]);
          }

          return forkJoin(
            worksheets.map(worksheet =>
              this.reportService.getSpreadsheetWorksheets(
                spreadsheetUrl,
                worksheet.title,
                warning.expectedHeaders
              ).pipe(
                map(response => ({
                  title: worksheet.title,
                  worksheetUrl: `${spreadsheetUrl.split('#')[0]}#gid=${worksheet.sheetId}`,
                  compatible: response.compatible === true,
                  emptyWorksheet: response.emptyWorksheet === true,
                  failed: false
                })),
                catchError(() => of({
                  title: worksheet.title,
                  worksheetUrl: '',
                  compatible: false,
                  emptyWorksheet: false,
                  failed: true
                }))
              )
            )
          );
        })
      )
      .subscribe({
        next: results => {
          if (this.worksheetReportTypeWarning !== warning) {
            return;
          }

          warning.compatibleWorksheets = results
            .filter(result => result.compatible)
            .map(result => ({
              title: result.title,
              worksheetUrl: result.worksheetUrl,
              emptyWorksheet: result.emptyWorksheet
            }));

          warning.isSearching = false;
          warning.searchComplete = true;

          if (results.some(result => result.failed)) {
            warning.message =
              'Some worksheets could not be checked. Only verified compatible worksheets are listed.';
          }
        },

        error: () => {
          if (this.worksheetReportTypeWarning !== warning) {
            return;
          }

          warning.isSearching = false;
          warning.message =
            'Unable to retrieve compatible worksheets.';
        }
      });
  }

  // Continue the export using a verified compatible worksheet.
  useCompatibleWorksheet(): void {
    const warning = this.worksheetReportTypeWarning;

    if (
      !warning ||
      !this.canResolveReportTypeWarning() ||
      !warning.compatibleWorksheets.some(
        worksheet => worksheet.title === warning.selectedWorksheet
      )
    ) {
      return;
    }

    const request: GoogleSpreadsheetRequest = {
      ...warning.request,
      sheetName: warning.selectedWorksheet,
      allowWorksheetCreation: false,
      ignoreReportTypeMismatch: false,
      duplicateReviewId: undefined,
      approvedDuplicateIndexes: undefined,
      timestampMode:
        this.includeHomeGigTimestamp ? 'include' : 'omit'
    };

    this.cancelReportTypeWarning();

    this.isExportingGoogleSheets = true;

    this.submitGoogleSheetsExport(request);
  }

  // Configure a new destination when no compatible worksheet exists.
  createReportTypeDestination(): void {
    const warning = this.worksheetReportTypeWarning;

    if (
      !warning ||
      !this.canResolveReportTypeWarning()
    ) {
      return;
    }

    this.openNewDestination();

    if (!this.isCreatingNewDestination) {
      return;
    }

    this.destinationUrlInput =
      warning.request.spreadsheetUrl || '';

    this.destinationWorksheetInput = '';

    this.cancelReportTypeWarning();

    setTimeout(() => {
      const input = document.getElementById(
        'destinationWorksheetInput'
      );

      input?.focus();
      input?.scrollIntoView({
        behavior: 'smooth',
        block: 'center'
      });
    }, 100);
  }

  // Dismiss an incompatible worksheet warning.
  cancelWorksheetCompatibilityWarning(): void {
    this.worksheetCompatibilityWarning = null;
    this.googleSheetsExportError = '';
    this.resetCompatibilityResolution();
  }

  // Count potentially duplicate rows approved for export.
  get selectedDuplicateCount(): number {
    return this.duplicateExportWarning?.duplicateRows
      .filter(row => row.append).length ?? 0;
  }

  // Identify the main item or order description column.
  get duplicateItemColumnIndex(): number {
    return this.duplicateExportWarning?.columnKeys.findIndex(
      key =>
        key === 'itemSold' ||
        key === 'itemsSold' ||
        key === 'orderSummary'
    ) ?? -1;
  }

  // Identify the report's purchase or order date column.
  get duplicateDateColumnIndex(): number {
    return this.duplicateExportWarning?.columnKeys.findIndex(
      key =>
        key === 'datePurchased' ||
        key === 'purchaseDate' ||
        key === 'orderDate'
    ) ?? -1;
  }

  // Submit the verified Google Sheets export request.
  private submitGoogleSheetsExport(
    request: GoogleSpreadsheetRequest
  ): void {
    
    // Request the Google Sheets export from the backend.
    this.reportService.createGoogleSpreadsheet(request).subscribe({
      next: (response) => {
        this.googleSpreadsheetUrl = response.spreadsheetUrl;
        this.googleSpreadsheetTitle = response.spreadsheetTitle;
        // Offer a title change after successfully modifying
        // an existing Google Spreadsheet.
        if (response.destination === 'existing') {
          this.hasSuggestedSpreadsheetTitle =
            Boolean(response.suggestedSpreadsheetTitle);

          this.spreadsheetTitleDraft =
            response.suggestedSpreadsheetTitle ||
            response.spreadsheetTitle;
        } else {
          this.spreadsheetTitleDraft = null;
          this.hasSuggestedSpreadsheetTitle = false;
        }
        this.googleSpreadsheetOrderCount =
          response.skippedDuplicateRowCount > 0
            ? null
            : response.orderCount;
        this.googleSpreadsheetQuickSaleCount = response.quickSaleCount;
        this.googleSpreadsheetQuickSaleLineItemCount = response.quickSaleLineItemCount;
        this.exportedGoogleReportType = response.reportType;
        this.googleSheetsExportMessage = response.message;
        // Confirm successful chronological sorting and movement tracking.
        if (response.chronologicalSortPerformed) {
          this.googleSheetsExportMessage +=
            ' All records were arranged in chronological order.';

          this.googleSheetsExportMessage +=
            ` ${response.movedRowCount ?? 0} record(s) changed row positions.`;

          if (response.movementHistoryRecorded) {
            this.googleSheetsExportMessage +=
              ' Movement history was recorded in the Moved by Home Gig column.';
          }
        }
        this.isExportingGoogleSheets = false;

        // Move the user's focus to the Open Google Sheets Spreadsheet link.
        setTimeout(() => {
          const spreadsheetLink = document.getElementById(
            'openGoogleSpreadsheet'
          );

          if (spreadsheetLink) {
            spreadsheetLink.focus({ preventScroll: true });

            spreadsheetLink.scrollIntoView({
              behavior: 'smooth',
              block: 'center',
              inline: 'nearest'
            });
          }
        }, 100);
      },

      error: (error) => {
        // Preserve a chronological conflict for user confirmation.
        if (error?.error?.code === 'CHRONOLOGICAL_CONFLICT') {
          this.chronologicalConflictWarning = {
            request: { ...request },
            chronologyReviewId: error.error.chronologyReviewId,
            canSortChronologically:
              error.error.canSortChronologically === true,
            chronologySortUnavailableReason:
              error.error.chronologySortUnavailableReason || null,
            trackMovementHistory: false,
            worksheetUrl: error.error.worksheetUrl,
            expectedHeaders: error.error.expectedHeaders,
            latestExistingDate: error.error.latestExistingDate,
            earliestIncomingDate: error.error.earliestIncomingDate,
            existingOutOfOrder: error.error.existingOutOfOrder,
            incomingBeforeExisting: error.error.incomingBeforeExisting,
            unrecognizedExistingDateCount:
              error.error.unrecognizedExistingDateCount,
            unrecognizedIncomingDateCount:
              error.error.unrecognizedIncomingDateCount,
            savedDestinationId: this.selectedSavedDestinationId,
            savedWorksheetName:
              this.selectedSavedDestination?.worksheetName.trim() ?? null,
            includeTimestamp: this.includeHomeGigTimestamp,
            message: ''
          };
        } else {
          this.chronologicalConflictWarning = null;
        }
        // Preserve a worksheet report type mismatch for resolution.
        if (
          error?.error?.code === 'WORKSHEET_REPORT_TYPE_MISMATCH'
        ) {
          this.worksheetReportTypeWarning = {
            request: { ...request },
            detectedReportType: error.error.detectedReportType,
            expectedHeaders: error.error.expectedHeaders,
            savedDestinationId: this.selectedSavedDestinationId,
            includeTimestamp: this.includeHomeGigTimestamp,
            compatibleWorksheets: [],
            expandedWorksheetInfo: '',
            selectedWorksheet: '',
            isSearching: false,
            searchComplete: false,
            message: ''
          };
        } else {
          this.worksheetReportTypeWarning = null;
        }
        // Preserve duplicate detection results for user confirmation.
        if (
          error?.error?.code === 'POTENTIAL_DUPLICATE_RECORDS'
        ) {
          this.duplicateExportWarning = {
            request: { ...request },
            matchingRowCount: error.error.matchingRowCount,
            totalRowCount: error.error.totalRowCount,
            duplicateReviewId: error.error.duplicateReviewId,
            timestampChoiceRequired:
              error.error.timestampChoiceRequired === true,
            timestampChoice: null,
            timestampChoiceError: '',
            headers: error.error.headers,
            columnKeys: error.error.columnKeys,
            duplicateRows: error.error.duplicateRows.map(
              (row: {
                rowIndex: number;
                values: (string | number | boolean | null)[];
              }) => ({
                ...row,
                append: false,
                expanded: true
              })
            )
          };
        } else {
          this.duplicateExportWarning = null;
        }
        // Preserve the detailed worksheet compatibility warning.
        if (
          error?.error?.code === 'WORKSHEET_FORMAT_MISMATCH' &&
          error?.error?.compatibility
        ) {
          this.worksheetCompatibilityWarning = {
            details: error.error.compatibility,
            timestampChoice: null,
            timestampChoiceError: '',
            request: { ...request },
            reportType: request.reportType,
            worksheetName: request.sheetName || '',
            spreadsheetUrl: request.spreadsheetUrl || ''
          };
        } else {
          this.worksheetCompatibilityWarning = null;
        }
        this.googleSheetsExportError =
          error?.error?.message ||
          'Failed to export to Google Sheets.';

        this.isExportingGoogleSheets = false;
      }
    });
  }

  // Apply the user-approved spreadsheet title.
  updateGoogleSpreadsheetTitle(): void {
    const newTitle = this.spreadsheetTitleDraft?.trim();

    if (
      this.isRenamingGoogleSpreadsheet ||
      !this.googleSpreadsheetUrl ||
      !newTitle ||
      newTitle === this.googleSpreadsheetTitle
    ) {
      return;
    }

    this.isRenamingGoogleSpreadsheet = true;
    this.spreadsheetTitleError = '';
    this.spreadsheetTitleMessage = '';

    this.reportService.renameGoogleSpreadsheet(
      this.googleSpreadsheetUrl,
      newTitle,
      this.googleSpreadsheetTitle
    ).subscribe({
      next: (response) => {
        this.googleSpreadsheetTitle =
          response.spreadsheetTitle;

        this.spreadsheetTitleMessage =
          response.message;

        this.spreadsheetTitleDraft = null;
        this.hasSuggestedSpreadsheetTitle = false;
        this.isRenamingGoogleSpreadsheet = false;
      },

      error: (error) => {
        // Refresh the displayed title if it was changed externally.
        if (
          typeof error?.error?.currentTitle === 'string'
        ) {
          this.googleSpreadsheetTitle =
            error.error.currentTitle;

          this.hasSuggestedSpreadsheetTitle = false;
        }

        this.spreadsheetTitleError =
          error?.error?.message ||
          'Unable to update the spreadsheet title.';

        this.isRenamingGoogleSpreadsheet = false;
      }
    });
  }

  // Dismiss the title update option without modifying the spreadsheet.
  keepCurrentSpreadsheetTitle(): void {
    if (this.isRenamingGoogleSpreadsheet) {
      return;
    }

    this.spreadsheetTitleDraft = null;
    this.hasSuggestedSpreadsheetTitle = false;
    this.spreadsheetTitleError = '';
  }

  // Move the user's focus to a displayed export warning.
  private scrollToExportWarning(elementId: string): void {
    setTimeout(() => {
      const warning = document.getElementById(elementId);

      if (warning) {
        warning.focus({ preventScroll: true });

        warning.scrollIntoView({
          behavior: 'smooth',
          block: 'center',
          inline: 'nearest'
        });
      }
    }, 100);
  }

  // Clear a previously generated spreadsheet when report settings change.
  private invalidateGeneratedSpreadsheet(): void {
    this.spreadsheetReady = false;
    this.csvBlob = null;
    this.generatedFileName = '';
  }

  // Determine whether the Generate Spreadsheet button
  // should be disabled.
  get isGenerateSpreadsheetDisabled(): boolean {
    return (
      this.isGenerating ||
      this.isLoadingDefaultDates ||
      this.isLoadingExportFormats ||
      this.isLoadingBusinessTimeZone ||
      !this.businessTimeZone ||
      this.isFormatEditorOpen ||
      this.formatHasUnsavedChanges ||
      !this.selectedFormatId
    );
  }

  generateSpreadsheet(): void {
    this.clearFormatMessages();
    if (this.isLoadingDefaultDates || this.isLoadingExportFormats) {
      this.errorMessage = 'Please wait for the default dates to load.';
      return;
    }

    // Make sure a saved spreadsheet format is selected.
    if (this.formatHasUnsavedChanges || !this.selectedFormatId) {
      this.errorMessage =
        'Please save your spreadsheet format before generating.';
      return;
    }

    // Ensure the business time zone is available.
    if (this.isLoadingBusinessTimeZone || !this.businessTimeZone) {
      this.errorMessage =
        'Please wait for the business time zone to load.';
      return;
    }

    // Prevent reports from including future dates.
    const today = this.getTodayInputValue();

    if (
      (this.startDate && this.startDate > today) ||
      (this.endDate && this.endDate > today)
    ) {
      this.errorMessage =
        'Start Date and End Date cannot be in the future.';
      return;
    }

    if (this.startDate && this.endDate && this.startDate > this.endDate) {
      this.errorMessage = 'Start date must be on or before end date.';
      return;
    }

    this.isGenerating = true;
    this.errorMessage = '';
    this.spreadsheetReady = false;
    this.csvBlob = null;
    this.generatedFileName = '';

    this.reportService.generateOrdersPaymentsCsv(
      this.startDate,
      this.endDate,
      this.reportType,
      this.selectedFormatId
    ).subscribe({
      next: (blob) => {
        this.csvBlob = blob;
        this.generatedFileName = this.buildFileName();
        this.spreadsheetReady = true;
        this.isGenerating = false;

        // Move the user's focus to the Download Spreadsheet button.
        setTimeout(() => {
          const downloadButton = document.getElementById(
            'downloadSpreadsheetButton'
          );

          if (downloadButton) {
            downloadButton.focus({ preventScroll: true });

            downloadButton.scrollIntoView({
              behavior: 'smooth',
              block: 'center',
              inline: 'nearest'
            });
          }
        }, 100);
      },
      error: () => {
        this.errorMessage = 'Failed to generate spreadsheet.';
        this.isGenerating = false;
      }
    });
  }

  downloadSpreadsheet(): void {
    this.clearFormatMessages();
    if (!this.csvBlob) {
      return;
    }

    const url = window.URL.createObjectURL(this.csvBlob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = this.generatedFileName;
    anchor.click();
    window.URL.revokeObjectURL(url);
  }

  private buildFileName(): string {
    let prefix = 'Orders_Payments';

    if (this.reportType === 'Quick Sales') {
      prefix = 'Quick_Sales';
    } else if (this.reportType === 'Quick Sales + Orders & Payments') {
      prefix = 'Orders_Payments_Quick_Sales';
    }

    if (this.startDate && this.endDate) {
      return `${prefix}_${this.startDate}_to_${this.endDate}.csv`;
    }

    if (this.startDate) {
      return `${prefix}_from_${this.startDate}.csv`;
    }

    if (this.endDate) {
      return `${prefix}_through_${this.endDate}.csv`;
    }

    return `${prefix}_All.csv`;
  }

  // Determine today's date using the business owner's saved time zone.
  getTodayInputValue(): string {
    if (!this.businessTimeZone) {
      return '';
    }

    return getBusinessDate(this.businessTimeZone);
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

  ngOnDestroy(): void {
    this.duplicateReviewObserver?.disconnect();
  }
}
