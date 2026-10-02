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
      future.routeConfig?.path === 's/:sessionId' &&
      future.paramMap.get('sessionId') !== current.paramMap.get('sessionId')
    ) {
      // Each room owns its editor, polling and access checks for its entire component lifetime.
      return false;
    }
    return super.shouldReuseRoute(future, current);
  }
}
