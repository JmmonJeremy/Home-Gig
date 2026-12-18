import { Injectable } from '@angular/core';
import { Subject } from 'rxjs';

@Injectable({
  providedIn: 'root'
})
export class QuickSaleReportNavigationService {

  // Allow other components to request Quick Sale report navigation.
  private readonly exportRequested = new Subject<void>();

  readonly exportRequested$ =
    this.exportRequested.asObservable();

  // Request the active Quick Sale component to export its report.
  requestExport(): void {
    this.exportRequested.next();
  }
}