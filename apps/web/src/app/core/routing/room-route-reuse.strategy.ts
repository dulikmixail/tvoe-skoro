import { Injectable } from '@angular/core';
import { BaseRouteReuseStrategy, type ActivatedRouteSnapshot } from '@angular/router';

@Injectable()
export class RoomRouteReuseStrategy extends BaseRouteReuseStrategy {
  override shouldReuseRoute(
    future: ActivatedRouteSnapshot,
    current: ActivatedRouteSnapshot,
  ): boolean {
    if (
      future.routeConfig === current.routeConfig &&
      ((['s/:sessionId', 'save/:sessionId'].includes(future.routeConfig?.path ?? '') &&
        future.paramMap.get('sessionId') !== current.paramMap.get('sessionId')) ||
        (future.routeConfig?.path === 'join/:token' &&
          future.paramMap.get('token') !== current.paramMap.get('token')))
    ) {
      // Each room owns its editor, polling and access checks for its entire component lifetime.
      return false;
    }
    return super.shouldReuseRoute(future, current);
  }
}
