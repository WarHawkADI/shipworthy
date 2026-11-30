import Resolver from '@forge/resolver';
import { createForgeService } from '../runtime/forge';
import { createResolverHandlers, type ResolverContextLike } from './handlers';

/** UI resolver invocations are stopped by Forge after 25 seconds. */
const RESOLVER_TIME_BUDGET_MS = 20_000;

const resolver = new Resolver();
const handlers = createResolverHandlers((identity) => createForgeService(identity, { timeBudgetMs: RESOLVER_TIME_BUDGET_MS }));

for (const [key, handle] of Object.entries(handlers)) {
  resolver.define(key, ({ payload, context }) => handle(payload, context as ResolverContextLike));
}

export const handler = resolver.getDefinitions();
