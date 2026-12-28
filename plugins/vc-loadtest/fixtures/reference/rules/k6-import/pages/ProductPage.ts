// Fixture: a page of harness v2.
import { Page } from './Page.ts';
import { ops } from '../operations/index.ts';
import http from 'k6/http';

export class ProductPage extends Page {
  open(id: string): void {
    const { api, think } = this.ctx;
    this.step('product page', () => { api.send(ops.getProduct, { id }); });
    think.pause('productPage');
    http.get(`${this.ctx.config.env.storefrontUrl}/x`);
  }
}
