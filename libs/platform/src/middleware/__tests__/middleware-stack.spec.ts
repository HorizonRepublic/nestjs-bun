import { PathMatcher } from '../../router/path-matcher.ts';
import { RoutePath } from '../../router/route-path.ts';
import type { ErrorHandler, RouteHandler } from '../../types/route.ts';
import type { Route } from '../../types/router.ts';
import { MiddlewareStack } from '../middleware-stack.ts';

const pass: RouteHandler = (_request, _response, next) => {
  next();
};

const handleError: ErrorHandler = (error, _request, _response, next) => {
  next(error);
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
    sut = new MiddlewareStack();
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

  it('is beside a route that nothing can match, until something can', () => {
    // Given
    sut.addBodyReader(() => null, pass);
    sut.add([pass], new PathMatcher(['/cats'], true));

    // Then
    expect(sut.isBeside(users)).toBe(true);

    // When
    sut.add([pass], new PathMatcher(['/users'], true));

    // Then
    expect(sut.isBeside(users)).toBe(false);
  });

  it('is not beside a route whose errors it handles', () => {
    // When
    sut.add([handleError], new PathMatcher(['/cats'], true));

    // Then
    expect(sut.isBeside(users)).toBe(false);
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
    sut.addBodyReader(() => null, pass);

    // Then
    expect(sut.listFor(users)).toHaveLength(3);
  });
});
