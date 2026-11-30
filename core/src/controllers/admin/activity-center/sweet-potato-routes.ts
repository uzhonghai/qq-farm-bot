import type { ActivityRouteContext } from './types';

export function mountSweetPotatoRoutes({ app, ctx, mountGet, withAccount }: ActivityRouteContext): void {
    const base = '/api/activity-center/sweet-potato';
    mountGet(base, 'getSweetPotatoActivity');
    mountGet(`${base}/catalog`, 'getSweetPotatoCatalog');
    mountGet(`${base}/records`, 'getSweetPotatoRecords');
    app.get(`${base}/quote`, withAccount((accountId, req) => ctx.provider.getSweetPotatoQuote(accountId, req.query.gid)));
    app.post(`${base}/:action`, withAccount((accountId, req) => (
        ctx.provider.operateSweetPotatoActivity(accountId, req.params.action, req.body ?? {})
    )));
}
