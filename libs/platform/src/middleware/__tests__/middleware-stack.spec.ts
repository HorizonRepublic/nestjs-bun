import { PathMatcher } from '../../router/path-matcher.ts';
import { RoutePath } from '../../router/route-path.ts';
import type { RouteHandler } from '../../types/route.ts';
import type { Route } from '../../types/router.ts';
import { MiddlewareStack } from '../middleware-stack.ts';

const pass: RouteHandler = (_request, _response, next) => {
  next();
};

const users: Route = {
  order: 0,
  methods: ['GET'],
  description: undefined,
  variants: RoutePath.expand('/users/:id'),
  handler: pass,
};

describe('MiddlewareStack', () => {
  let sut: MiddlewareStack;

  beforeEach(() => {
    sut = new MiddlewareStack(pass);
  });

  it('keeps for a route only what may match its paths, and everything without a route', () => {
    // Given
    sut.add([pass], new PathMatcher(['/users'], true));
    sut.add([pass], new PathMatcher(['/cats'], true));
    sut.add([pass]);

    // When / Then
    expect(sut.listFor(users)).toHaveLength(2);
    expect(sut.listFor(null)).toHaveLength(3);
  });

  it('runs middleware added after the first request of a route', () => {
    // Given
    sut.add([pass]);
    sut.listFor(users);

    // When
    sut.add([pass]);

    // Then
    expect(sut.listFor(users)).toHaveLength(2);

    // When
    sut.addBodyReader();

    // Then
    expect(sut.listFor(users)).toHaveLength(3);
  });
});
