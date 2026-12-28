// Fixture: a page of harness v2.
import { Page } from './Page.ts';
import { ops } from '../operations/index.ts';

export class ProductPage extends Page {
  open(id: string): void {
    const { api, think } = this.ctx;
    this.step('product page', () => { api.send(ops.getProduct, { id }); api.send(ops.getMe, undefined); });
    think.pause('productPage');
  }
}
