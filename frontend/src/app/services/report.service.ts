import { Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../environments/environment';

export interface GoogleAuthorizationResponse {
  authorizationUrl: string;
}

export interface GoogleConnectionStatus {
  connected: boolean;
  connectedAt: string | null;
  scope: string | null;
  googleAccountEmail: string | null;
}

// Information about an individual Google worksheet.
export interface GoogleWorksheet {
  sheetId: number;
  title: string;
  index: number;
  sheetType: string;
}

// Detailed compatibility results for an existing worksheet.
export interface GoogleWorksheetCompatibility {
  compatible: boolean;
  hasWorksheetData: boolean;
  expectedHeaders: string[];
  actualHeaders: (string | number | boolean | null)[];
  missingHeaders: string[];
  unexpectedHeaders: (string | number | boolean | null)[];
  duplicateHeaders: (string | number | boolean)[];
  blankHeaderColumns: number[];
  unexpectedDataColumns: number[];
  columnOrderMismatch: boolean;
  missingHeaderRow: boolean;
  missingTimestampColumn: boolean;
  headerRowIndex: number | null;
  ambiguousHeaderRow: boolean;
  canUseWithoutTimestamp: boolean;
}

// Information about a Google Spreadsheet and its worksheets.
export interface GoogleSpreadsheetWorksheetsResponse {
  spreadsheetId: string;
  spreadsheetUrl: string;
  spreadsheetTitle: string;
  worksheets: GoogleWorksheet[];
  compatible?: boolean;
  emptyWorksheet?: boolean;
}

export type GoogleSheetsDestination = 'new' | 'existing';

export interface GoogleSavedDestination {
  _id: string;
  spreadsheetUrl: string;
  worksheetName: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface GoogleSheetsConfiguration {
  defaultDestination: GoogleSheetsDestination;
  defaultSavedDestinationId: string | null;
  savedDestinations: GoogleSavedDestination[];
}

export interface GoogleSavedDestinationPayload {
  spreadsheetUrl: string;
  worksheetName: string;
}

export interface GoogleSheetsConfigurationResponse
  extends GoogleSheetsConfiguration {
  message: string;
  savedDestination?: GoogleSavedDestination;
}

export interface SpreadsheetExportColumn {
  key: string;
  label: string;
  included: boolean;
}

export interface SpreadsheetExportFormat {
  _id: string;
  reportType: string;
  formatName: string;
  quickSaleColumns: SpreadsheetExportColumn[];
  orderColumns: SpreadsheetExportColumn[];
  combinedColumns: SpreadsheetExportColumn[];  
  isDefault: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface SpreadsheetExportFormatsResponse {
  originalColumns: {
    quickSaleColumns: Omit<SpreadsheetExportColumn, 'included'>[];
    orderColumns: Omit<SpreadsheetExportColumn, 'included'>[];
    combinedColumns: Omit<SpreadsheetExportColumn, 'included'>[];
    
  };
  savedFormats: SpreadsheetExportFormat[];
  defaultFormatIds: Record<string, string | null>;
}

export interface SpreadsheetExportFormatPayload {
  reportType: string;
  formatName: string;
  quickSaleColumns: SpreadsheetExportColumn[];
  orderColumns: SpreadsheetExportColumn[];
  combinedColumns: SpreadsheetExportColumn[];
  isDefault: boolean;
}

export interface SpreadsheetExportFormatResponse {
  message: string;
  savedFormat: SpreadsheetExportFormat;
}

export interface GoogleSpreadsheetRequest {
  reportType: string;
  startDate: string | null;
  endDate: string | null;
  formatId: string;
  destination: 'new' | 'existing';
  spreadsheetUrl?: string | null;
  sheetName?: string | null;
  allowWorksheetCreation?: boolean;
  sortChronologically?: boolean;
  trackMovementHistory?: boolean;
  chronologyReviewId?: string;
  duplicateReviewId?: string;
  approvedDuplicateIndexes?: number[];
  timestampMode?: 'include' | 'add' | 'omit';
  ignoreReportTypeMismatch?: boolean;
}

export interface GoogleSpreadsheetResponse {
  message: string;
  spreadsheetId: string;
  spreadsheetUrl: string;
  spreadsheetTitle: string;
  suggestedSpreadsheetTitle?: string | null;
  orderCount: number;
  generatedAt: string;
  reportType: string;
  quickSaleCount: number;
  quickSaleLineItemCount: number;
  formatName: string;
  usedCustomFormat: boolean;
  destination: 'new' | 'existing';
  worksheetName: string;
  appendedRowCount: number;
  skippedDuplicateRowCount: number;
  chronologicalSortPerformed?: boolean;
  movedRowCount?: number;
  movementHistoryRecorded?: boolean;
}

export interface ReportDefaultDates {
  reportType: string;
  startDate: string;
  endDate: string;
  hasEntries: boolean;
}

@Injectable({
  providedIn: 'root'
})
export class ReportService {
  private apiUrl = `${environment.apiUrl}/reports`;
  private googleSheetsApiUrl = `${environment.apiUrl}/google-sheets`;

  constructor(private http: HttpClient) {}

  // Retrieve default report dates based on the selected report type.
  getReportDefaultDates(reportType: string): Observable<ReportDefaultDates> {
    const params = new HttpParams().set('reportType', reportType);

    return this.http.get<ReportDefaultDates>(
      `${this.apiUrl}/default-dates`,
      { params }
    );
  }
  // Generate existing CSV export.
  generateOrdersPaymentsCsv(
    startDate: string,
    endDate: string,
    reportType: string,
    formatId: string = 'original'
  ): Observable<Blob> {
    let params = new HttpParams();
    params = params.set('reportType', reportType);
    params = params.set('formatId', formatId);

    if (startDate) {
      params = params.set('startDate', startDate);
    }

    if (endDate) {
      params = params.set('endDate', endDate);
    }

    return this.http.get(`${this.apiUrl}/orders-payments.csv`, {
      params,
      responseType: 'blob'
    });
  }

  // Start Google account authorization.
  connectGoogleAccount(): Observable<GoogleAuthorizationResponse> {
    return this.http.post<GoogleAuthorizationResponse>(
      `${this.googleSheetsApiUrl}/connect`,
      {},
      {
        withCredentials: true
      }
    );
  }

  // Retrieve the logged-in user's Google connection status.
  getGoogleConnectionStatus(): Observable<GoogleConnectionStatus> {
    return this.http.get<GoogleConnectionStatus>(
      `${this.googleSheetsApiUrl}/status`,
      {
        withCredentials: true
      }
    );
  }

  // Retrieve the available worksheets from an existing
  // Google Spreadsheet using the owner's connected Google account.
  getSpreadsheetWorksheets(
    spreadsheetUrl: string,
    worksheetName?: string,
    expectedHeaders?: string[]
  ): Observable<GoogleSpreadsheetWorksheetsResponse> {
    return this.http.post<GoogleSpreadsheetWorksheetsResponse>(
      `${this.googleSheetsApiUrl}/worksheets`,
      {
        spreadsheetUrl,
        worksheetName,
        expectedHeaders
      },
      {
        withCredentials: true
      }
    );
  }

  // Retrieve the owner's saved Google Sheets configuration.
  getGoogleSheetsConfiguration(): Observable<GoogleSheetsConfiguration> {
    return this.http.get<GoogleSheetsConfiguration>(
      `${this.googleSheetsApiUrl}/configuration`,
      {
        withCredentials: true
      }
    );
  }

  // Save a new Google Spreadsheet destination.
  createSavedDestination(
    payload: GoogleSavedDestinationPayload
  ): Observable<GoogleSheetsConfigurationResponse> {
    return this.http.post<GoogleSheetsConfigurationResponse>(
      `${this.googleSheetsApiUrl}/destinations`,
      payload,
      {
        withCredentials: true
      }
    );
  }

  // Update an existing saved Google Spreadsheet destination.
  updateSavedDestination(
    destinationId: string,
    payload: GoogleSavedDestinationPayload
  ): Observable<GoogleSheetsConfigurationResponse> {
    return this.http.put<GoogleSheetsConfigurationResponse>(
      `${this.googleSheetsApiUrl}/destinations/${destinationId}`,
      payload,
      {
        withCredentials: true
      }
    );
  }

  // Delete a saved Google Spreadsheet destination from Home Gig.
  deleteSavedDestination(
    destinationId: string
  ): Observable<GoogleSheetsConfigurationResponse> {
    return this.http.delete<GoogleSheetsConfigurationResponse>(
      `${this.googleSheetsApiUrl}/destinations/${destinationId}`,
      {
        withCredentials: true
      }
    );
  }

  // Set New or Existing as the default export destination.
  setDefaultDestination(
    destination: GoogleSheetsDestination
  ): Observable<GoogleSheetsConfigurationResponse> {
    return this.http.put<GoogleSheetsConfigurationResponse>(
      `${this.googleSheetsApiUrl}/configuration/default-destination`,
      {
        destination
      },
      {
        withCredentials: true
      }
    );
  }

  // Set the default saved Google Spreadsheet destination.
  setDefaultSavedDestination(
    destinationId: string
  ): Observable<GoogleSheetsConfigurationResponse> {
    return this.http.put<GoogleSheetsConfigurationResponse>(
      `${this.googleSheetsApiUrl}/configuration/default-saved-destination`,
      {
        destinationId
      },
      {
        withCredentials: true
      }
    );
  }

  // Retrieve all saved Google export formats.
  getSpreadsheetExportFormats(): Observable<SpreadsheetExportFormatsResponse> {
    return this.http.get<SpreadsheetExportFormatsResponse>(
      `${this.apiUrl}/formats`,
      { withCredentials: true }
    );
  }

  // Create a new saved export format.
  createSpreadsheetExportFormat(
    payload: SpreadsheetExportFormatPayload
  ): Observable<SpreadsheetExportFormatResponse> {
    return this.http.post<SpreadsheetExportFormatResponse>(
      `${this.apiUrl}/formats`,
      payload,
      { withCredentials: true }
    );
  }

  // Update an existing saved export format.
  updateSpreadsheetExportFormat(
    formatId: string,
    payload: Omit<SpreadsheetExportFormatPayload, 'reportType'>
  ): Observable<SpreadsheetExportFormatResponse> {
    return this.http.put<SpreadsheetExportFormatResponse>(
      `${this.apiUrl}/formats/${formatId}`,
      payload,
      { withCredentials: true }
    );
  }

  // Delete an individual saved export format.
  deleteSpreadsheetExportFormat(
    formatId: string
  ): Observable<{ message: string; formatId: string; reportType: string }> {
    return this.http.delete<{
      message: string;
      formatId: string;
      reportType: string;
    }>(
      `${this.apiUrl}/formats/${formatId}`,
      { withCredentials: true }
    );
  }

  // Restore the original Home Gig format as the default.
  restoreOriginalSpreadsheetExportFormat(
    reportType: string
  ): Observable<{ message: string; reportType: string }> {
    return this.http.post<{
      message: string;
      reportType: string;
    }>(
      `${this.apiUrl}/formats/${encodeURIComponent(reportType)}/restore-original`,
      {},
      { withCredentials: true }
    );
  }

  // Export using the selected format and destination.
  createGoogleSpreadsheet( request: GoogleSpreadsheetRequest): Observable<GoogleSpreadsheetResponse> {
    return this.http.post<GoogleSpreadsheetResponse>(
      `${this.googleSheetsApiUrl}/export`,
    request,
      {
        withCredentials: true
      }
    );
  }

  // Rename an existing Google Spreadsheet.
  renameGoogleSpreadsheet(
    spreadsheetUrl: string,
    newTitle: string,
    currentTitle: string
  ): Observable<{
    message: string;
    spreadsheetTitle: string;
  }> {
    return this.http.put<{
      message: string;
      spreadsheetTitle: string;
    }>(
      `${this.googleSheetsApiUrl}/title`,
      {
        spreadsheetUrl,
        newTitle,
        currentTitle
      },
      {
        withCredentials: true
      }
    );
  }
}
