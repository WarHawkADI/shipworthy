import Resolver from '@forge/resolver';
import { createForgeService } from '../runtime/forge';
import { createResolverHandlers, type ResolverContextLike } from './handlers';

const resolver = new Resolver();
const handlers = createResolverHandlers(createForgeService);

for (const [key, handle] of Object.entries(handlers)) {
  resolver.define(key, ({ payload, context }) => handle(payload, context as ResolverContextLike));
}

export const handler = resolver.getDefinitions();
