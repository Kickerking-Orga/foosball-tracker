import {Component, inject, viewChild} from '@angular/core';
import {TableChoice} from './examples';
import {LivePage} from './live-page';

/** Builds the live page anew for a table with other dimensions or figures. */
@Component({
  selector: 'app-live-host',
  imports: [LivePage],
  template: `@for (table of [choice.profile()]; track table) {
    <app-live-page />
  }`,
})
export class LiveHost {
  protected readonly choice = inject(TableChoice);
  private readonly page = viewChild(LivePage);

  canLeave(): boolean {
    return this.page()?.canLeave() ?? true;
  }
}
