import { Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../environments/environment';

export interface CreateQuickSaleRequest {
  datePurchased: string;
  productId: string;
  quantity: number;
  unitPrice: number;
}

export interface CreateQuickSaleResponse {
  message: string;
  quickSale: {
    _id: string;
    orderNumber: string;
    orderTotal: number;
  };
}

// Complete individual Quick Sale record used by the edit form.
export interface QuickSaleRecord {
  _id: string;
  orderNumber: string;
  orderDate: string;
  orderTotal: number;

  items: {
    productId: string;
    productName: string;
    quantity: number;
    unitPrice: number;
    lineTotal: number;
  }[];
}

// Response returned when retrieving an individual Quick Sale.
export interface QuickSaleDetailsResponse {
  quickSale: QuickSaleRecord;
}

// Individual transactions included in a grouped Quick Sales history entry.
export interface QuickSaleTransaction {
  _id: string;
  orderNumber: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
}

export interface QuickSaleHistoryItem {
  date: string;
  productId: string;
  productName: string;
  quantitySold: number;
  moneyReceived: number;
  transactionCount: number;
  transactions: QuickSaleTransaction[];
}

export interface QuickSaleHistoryResponse {
  startDate: string;
  endDate: string;
  sales: QuickSaleHistoryItem[];
  totalReceived: number;
  totalQuantitySold: number;
}

export interface QuickSaleYearlyTotal {
  year: number;
  totalReceived: number;
  transactionCount: number;
}

export interface QuickSaleYearlyTotalsResponse {
  yearlyTotals: QuickSaleYearlyTotal[];
  latestYear: number | null;
}

@Injectable({
  providedIn: 'root'
})
export class QuickSaleService {
  private apiUrl = `${environment.apiUrl}/quick-sales`;

  constructor(private http: HttpClient) {}

  createQuickSale(
    quickSale: CreateQuickSaleRequest
  ): Observable<CreateQuickSaleResponse> {
    return this.http.post<CreateQuickSaleResponse>(
      this.apiUrl,
      quickSale
    );
  }

  // Retrieve an individual Quick Sale for editing.
  getQuickSaleById(id: string): Observable<QuickSaleDetailsResponse> {
    return this.http.get<QuickSaleDetailsResponse>(
      `${this.apiUrl}/${id}`
    );
  }

  // Update an existing Quick Sale without creating a new transaction.
  updateQuickSale(
    id: string,
    quickSale: CreateQuickSaleRequest
  ): Observable<CreateQuickSaleResponse> {
    return this.http.put<CreateQuickSaleResponse>(
      `${this.apiUrl}/${id}`,
      quickSale
    );
  }

  // Delete an individual Quick Sale.
  deleteQuickSale(id: string): Observable<{ message: string }> {
    return this.http.delete<{ message: string }>(
      `${this.apiUrl}/${id}`
    );
  }

  // Retrieve Quick Sales grouped by date and product.
  getQuickSaleHistory(
    startDate: string,
    endDate: string
  ): Observable<QuickSaleHistoryResponse> {
    const params = new HttpParams()
      .set('startDate', startDate)
      .set('endDate', endDate);

    return this.http.get<QuickSaleHistoryResponse>(
      `${this.apiUrl}/history`,
      { params }
    );
  }

  // Retrieve full calendar-year Quick Sale totals.
  getQuickSaleYearlyTotals(): Observable<QuickSaleYearlyTotalsResponse> {
    return this.http.get<QuickSaleYearlyTotalsResponse>(
      `${this.apiUrl}/yearly-totals`
    );
  }
}