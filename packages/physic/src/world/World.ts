import { Entity } from '../physics/Entity';
import { Integrator, IntegrationMethod } from '../physics/integrator';
import { CollisionResolver } from '../collision/resolver';
import { SpatialHash } from '../collision/spatial-hash';
import { testCollision, createCollider } from '../collision/detector';
import { CollisionInfo } from '../collision/Collider';
import { EventSystem } from './events';
import { SpatialPartition } from './SpatialPartition';
import { Vector2 } from '../core/math/Vector2';
import { AABB } from '../core/math/AABB';
import { Ray, RaycastHit } from '../collision/Ray';
import type { EntityConfig, EntityPositionBatch } from '../physics/Entity';
import { sweepEntities, type SweepResult } from '../collision/sweep';
import { invalidateCollider } from '../collision/collider-cache';
import { sortByCollationKey } from './collision-order';

/**
 * World configuration
 */
export interface WorldConfig {
  /** Time step for simulation (default: 1/60 for 60 FPS) */
  timeStep?: number;
  /** Integration method (default: Euler) */
  integrationMethod?: IntegrationMethod;
  /** Gravity vector (default: zero for top-down) */
  gravity?: Vector2;
  /** Spatial partition cell size (default: 100) */
  spatialCellSize?: number;
  /** Spatial partition grid width (default: 100) */
  spatialGridWidth?: number;
  /** Spatial partition grid height (default: 100) */
  spatialGridHeight?: number;
  /** Enable sleep for inactive entities (default: true) */
  enableSleep?: boolean;
  /** Tile width for grid-based logic (default: 32) */
  tileWidth?: number;
  /** Tile height for grid-based logic (default: 32) */
  tileHeight?: number;
  /** Sleep threshold in seconds (default: 0.5) */
  sleepThreshold?: number;
  /** Velocity threshold for sleep detection (default: 0.01) */
  sleepVelocityThreshold?: number;
  /** Custom spatial partition (optional) */
  spatialPartition?: SpatialPartition;
  /**
   * Optional quantization step (world units) applied to positions after every tick.
   * Set to a positive number (e.g. 1/16) to reduce floating point drift for networking.
   */
  positionQuantizationStep?: number;
  /**
   * Optional quantization step (world units / second) applied to velocities after every tick.
   * Set to a positive number (e.g. 1/256) to enforce deterministic clamps.
   */
  velocityQuantizationStep?: number;
  /**
   * Number of collision-resolution iterations per tick (default: 3).
   * Higher values further reduce interpenetration in crowded scenes.
   */
  resolverIterations?: number;
  /** Custom collision resolver factor controlling how aggressively overlaps are corrected. */
  positionCorrectionFactor?: number;
  /** Maximum positional correction applied per iteration (world units). */
  maxPositionCorrection?: number;
  /** Minimum penetration depth before a collision is resolved. */
  minPenetrationDepth?: number;
}

/** What an entity was when it was last synchronized with the partition. Plain fields: they are compared at every step. */
interface SyncRecord {
  entity: Entity;
  /** Whether the step looks for direct changes of the entity: no longer when it is removed, or static with `manualSync` */
  watched: boolean;
  /** False until the first synchronization */
  synced: boolean;
  /** Collection that holds the entity, right as long as `state` and `invMass` are those of the entity */
  isStatic: boolean;
  state: number;
  invMass: number;
  x: number;
  y: number;
  rotation: number;
  width: number;
  height: number;
  radius: number;
  capsuleRadius: number;
  capsuleHeight: number;
}

/**
 * Physics world
 * 
 * Manages entities, physics simulation, collisions, and events.
 * 
 * @example
 * ```typescript
 * const world = new World({ timeStep: 1/60 });
 * const entity = world.addEntity({ position: { x: 0, y: 0 }, radius: 10 });
 * world.step();
 * ```
 */
export class World {
  private entities: Set<Entity> = new Set();
  /** First entity added for each UUID, so that a lookup does not scan every entity */
  private entitiesByUUID: Map<Entity['uuid'], Entity> = new Map();
  // Separate collections for performance
  private staticEntities: Set<Entity> = new Set();
  private dynamicEntities: Set<Entity> = new Set();
  private integrator: Integrator;
  private readonly positionBatch: EntityPositionBatch = { active: false, dirty: new Set() };
  private resolver: CollisionResolver;
  private spatialPartition: SpatialPartition;
  private events: EventSystem;
  private timeStep: number;
  private enableSleep: boolean;
  private tileWidth: number;
  private tileHeight: number;
  private sleepThreshold: number;
  private sleepVelocityThreshold: number;
  private previousCollisions: Map<string, CollisionInfo> = new Map();
  /**
   * Sleeping entities that did not change since the previous step. Nothing can change for them unless an awake entity
   * reaches them, so the step does not synchronize them again and they do not start a collision query.
   */
  private restingEntities: Set<Entity> = new Set();
  /** Dynamic entities that are not resting in the current step, followed by the resting ones that an entity reached */
  private activeEntities: Entity[] = [];
  /** False for the next step when an entity was added or a static entity changed: every entity is then checked. */
  private restAllowed = false;
  private syncRecords: Map<Entity, SyncRecord> = new Map();
  /** The watched records. Those that are no longer watched stay until the next step. */
  private watchedRecords: SyncRecord[] = [];
  private watchedRecordsStale = false;
  // Reused set for spatial queries to avoid allocation
  private queryResults: Set<Entity> = new Set();
  private readonly positionQuantizationStep: number | null;
  private readonly velocityQuantizationStep: number | null;
  private readonly resolverIterations: number;

  /**
   * Creates a new physics world
   * 
   * @param config - World configuration
   */
  constructor(config: WorldConfig = {}) {
    this.timeStep = config.timeStep ?? 1 / 60;
    this.enableSleep = config.enableSleep ?? true;
    this.tileWidth = config.tileWidth ?? 32;
    this.tileHeight = config.tileHeight ?? 32;
    this.sleepThreshold = config.sleepThreshold ?? 0.5;
    this.sleepVelocityThreshold = config.sleepVelocityThreshold ?? 0.01;
    this.positionQuantizationStep =
      typeof config.positionQuantizationStep === 'number' && config.positionQuantizationStep > 0
        ? config.positionQuantizationStep
        : null;
    this.velocityQuantizationStep =
      typeof config.velocityQuantizationStep === 'number' && config.velocityQuantizationStep > 0
        ? config.velocityQuantizationStep
        : null;

    // Create integrator
    const integratorConfig: {
      deltaTime: number;
      method?: IntegrationMethod;
      gravity?: Vector2;
    } = {
      deltaTime: this.timeStep,
      method: config.integrationMethod ?? IntegrationMethod.Euler,
    };
    if (config.gravity) {
      integratorConfig.gravity = config.gravity;
    }
    this.integrator = new Integrator(integratorConfig);

    // Create collision resolver
    this.resolverIterations = Math.max(1, Math.floor(config.resolverIterations ?? 3));
    const resolverConfig: any = {};
    if (config.positionCorrectionFactor !== undefined) resolverConfig.positionCorrectionFactor = config.positionCorrectionFactor;
    if (config.maxPositionCorrection !== undefined) resolverConfig.maxPositionCorrection = config.maxPositionCorrection;
    if (config.minPenetrationDepth !== undefined) resolverConfig.minPenetrationDepth = config.minPenetrationDepth;

    this.resolver = new CollisionResolver(resolverConfig);

    // Create spatial partition
    if (config.spatialPartition) {
      this.spatialPartition = config.spatialPartition;
    } else {
      this.spatialPartition = new SpatialHash(
        config.spatialCellSize ?? 100,
        config.spatialGridWidth ?? 100,
        config.spatialGridHeight ?? 100
      );
    }

    // Create event system
    this.events = new EventSystem();
  }

  /**
   * Gets the event system
   * 
   * @returns Event system instance
   */
  public getEvents(): EventSystem {
    return this.events;
  }

  /**
   * Returns the fixed simulation time step.
   *
   * @returns Time step in seconds
   */
  public getTimeStep(): number {
    return this.timeStep;
  }

  /**
   * Adds an entity to the world
   * 
   * @param entity - Entity to add
   * @returns The added entity
   */
  public addEntity(entity: Entity): Entity {
    if (!this.entities.has(entity)) {
      this.entities.add(entity);
      this.createSyncRecord(entity);
    }
    if (!this.entitiesByUUID.has(entity.uuid)) {
      this.entitiesByUUID.set(entity.uuid, entity);
    }
    entity.positionBatch = this.positionBatch;
    this.restAllowed = false;
    this.syncEntityCollection(entity);
    this.spatialPartition.insert(entity);
    this.events.emitEntityAdded(entity);
    return entity;
  }

  /**
   * Synchronizes an entity with the world's broad-phase structures.
   *
   * Call this after manually changing an entity position, dimensions, or state
   * outside the normal physics step.
   *
   * @param entity - Entity to synchronize
   */
  public updateEntity(entity: Entity): void {
    if (!this.entities.has(entity)) {
      return;
    }
    invalidateCollider(entity);
    this.restAllowed = false;
    this.syncEntity(entity);
  }

  private syncEntity(entity: Entity): void {
    this.syncEntityCollection(entity);
    this.spatialPartition.update(entity);
    this.rememberSynced(entity);
  }

  /**
   * Queries entities in an AABB region.
   *
   * The returned array comes from the broad-phase partition and may contain
   * false positives from overlapping cells.
   *
   * @param bounds - AABB to query
   * @returns Array of entities in overlapping partition cells
   */
  public queryAABB(bounds: AABB): Entity[] {
    return Array.from(this.spatialPartition.queryAABB(bounds));
  }

  /**
   * Performs a raycast against all entities in the world.
   * 
   * @param origin - Starting point of the ray
   * @param direction - Direction of the ray (normalized)
   * @param length - Maximum length (default: Infinity)
   * @param mask - Optional collision mask (layer)
   * @param filter - Optional filter function (return true to include entity)
   * @returns Raycast hit info if hit, null otherwise
   */
  public raycast(origin: Vector2, direction: Vector2, length: number = Infinity, mask?: number, filter?: (entity: Entity) => boolean): RaycastHit | null {
    const ray = new Ray(origin, direction, length);
    return this.spatialPartition.raycast(ray, mask, filter);
  }

  /**
   * Creates and adds a new entity
   * 
   * @param config - Entity configuration
   * @returns Created entity
   */
  public createEntity(config: EntityConfig): Entity {
    const entity = new Entity(config);
    return this.addEntity(entity);
  }

  /**
   * Removes an entity from the world
   * 
   * @param entity - Entity to remove
   */
  public removeEntity(entity: Entity): void {
    if (this.entities.delete(entity)) {
      const record = this.syncRecords.get(entity);
      if (record) {
        this.unwatch(record);
        this.syncRecords.delete(entity);
      }
      entity.positionBatch = null;
      this.positionBatch.dirty.delete(entity);
      if (this.entitiesByUUID.get(entity.uuid) === entity) {
        this.entitiesByUUID.delete(entity.uuid);
        // Another entity can share the UUID: it becomes the one that a lookup returns
        for (const other of this.entities) {
          if (other.uuid === entity.uuid) {
            this.entitiesByUUID.set(other.uuid, other);
            break;
          }
        }
      }
      this.staticEntities.delete(entity);
      this.dynamicEntities.delete(entity);
      this.restingEntities.delete(entity);
      this.spatialPartition.remove(entity);
      this.events.emitEntityRemoved(entity);
    }
  }

  /**
   * Gets all entities in the world
   * 
   * @returns Array of entities
   */
  public getEntities(): Entity[] {
    return Array.from(this.entities);
  }

  /**
   * Gets an entity by UUID
   * 
   * @param uuid - Entity UUID
   * @returns Entity or undefined
   */
  public getEntityByUUID(uuid: string): Entity | undefined {
    return this.entitiesByUUID.get(uuid);
  }

  /**
   * Steps the physics simulation forward
   * 
   * Updates all entities, detects and resolves collisions.
   */
  public step(): void {
    // The integrator and the resolver can move an entity several times in one step:
    // position handlers are called once per entity, after the resolution.
    let firstPassCollisions: CollisionInfo[] = [];
    this.positionBatch.active = true;
    try {
      // Pick up direct position/state mutations made since the previous step.
      this.refreshEntitiesInPartition();

      // Clear forces and integrate
      for (const entity of this.dynamicEntities) {
        if (!entity.isSleeping()) {
          const startPos = entity.position.clone();
          this.integrator.integrate(entity);

          // Check for tile change
          this.updateEntityTile(entity, startPos);

          // CCD: Check for tunneling if enabled
          if (entity.continuous) {
            this.performCCD(entity);
          }
        }
      }

      // Broad-phase queries below must use post-integration positions.
      this.refreshDynamicEntitiesInPartition();

      for (let iteration = 0; iteration < this.resolverIterations; iteration++) {
        const collisions = this.detectCollisions();
        if (iteration === 0) {
          firstPassCollisions = collisions;
        }
        if (collisions.length === 0) {
          break;
        }
        this.sortCollisionsForDeterminism(collisions);
        this.resolver.resolveAll(collisions);
        this.refreshDynamicEntitiesInPartition();
      }

      if (this.positionQuantizationStep !== null || this.velocityQuantizationStep !== null) {
        this.quantizeEntities();
        this.refreshDynamicEntitiesInPartition();
      }
    } finally {
      this.flushPositionChanges();
    }

    this.handleCollisionEvents(firstPassCollisions);

    if (this.enableSleep) {
      this.updateSleepState();
    }
  }

  /**
   * Detects collisions using spatial partition
   * 
   * @returns Array of collision infos
   */
  /**
   * Detects collisions using spatial partition
   * 
   * @returns Array of collision infos
   */
  private detectCollisions(): CollisionInfo[] {
    const collisions: CollisionInfo[] = [];

    // Only dynamic entities initiate collision checks
    const resting = this.restingEntities;
    const active = this.activeEntities;
    // A resting entity is only reached by an entity that moves, which starts the check itself
    for (let i = 0; i < active.length; i++) {
      const entity = active[i]!;
      if (resting.has(entity)) {
        continue;
      }
      // Query nearby entities using reused set
      const nearby = this.spatialPartition.query(entity, this.queryResults);

      for (const other of nearby) {
        // Avoid duplicate checks for dynamic-dynamic pairs
        // For dynamic-dynamic: only check if entity.uuid < other.uuid
        // For dynamic-static: always check (since static won't initiate)
        // For dynamic-resting: always check (since resting won't initiate)
        if (other.isDynamic() && entity.uuid > other.uuid && !resting.has(other)) {
          continue;
        }

        // Test collision
        const collision = testCollision(entity, other);
        if (collision) {
          collisions.push(collision);
          // The resolver can push a resting entity: keep its cells right for the rest of the step
          if (resting.has(other) && !active.includes(other)) {
            active.push(other);
          }
        }
      }
    }

    return collisions;
  }

  private sortCollisionsForDeterminism(collisions: CollisionInfo[]): void {
    sortByCollationKey(collisions, (collision) => this.getCollisionKey(collision));
  }

  private getCollisionKey(collision: CollisionInfo): string {
    const idA = collision.entityA.uuid;
    const idB = collision.entityB.uuid;
    return idA < idB ? `${idA}-${idB}` : `${idB}-${idA}`;
  }

  /**
   * Handles collision enter/exit events
   * 
   * @param collisions - Current frame collisions
   */
  private handleCollisionEvents(collisions: CollisionInfo[]): void {
    const currentCollisions = new Map<string, CollisionInfo>();

    // Process current collisions
    for (const collision of collisions) {
      const pairKey = collision.entityA.uuid < collision.entityB.uuid
        ? `${collision.entityA.uuid}-${collision.entityB.uuid}`
        : `${collision.entityB.uuid}-${collision.entityA.uuid}`;

      currentCollisions.set(pairKey, collision);

      // Check if this is a new collision
      if (!this.previousCollisions.has(pairKey)) {
        this.events.emitCollisionEnter(collision);
        collision.entityA.notifyCollisionEnter(collision, collision.entityB);
        collision.entityB.notifyCollisionEnter(collision, collision.entityA);
      }
    }

    // Check for exit collisions
    for (const [pairKey, collision] of this.previousCollisions) {
      if (!currentCollisions.has(pairKey)) {
        // Neither side moved nor was checked in this step: the collision still holds
        if (this.isUnchecked(collision.entityA) && this.isUnchecked(collision.entityB)) {
          currentCollisions.set(pairKey, collision);
          continue;
        }
        this.events.emitCollisionExit(collision);
        collision.entityA.notifyCollisionExit(collision, collision.entityB);
        collision.entityB.notifyCollisionExit(collision, collision.entityA);
      }
    }

    // Update previous collisions
    this.previousCollisions = currentCollisions;
  }


  /**
   * Updates sleep state for entities
   */
  private updateSleepState(): void {
    // An entity unfrozen since the start of this step joins them at the next one
    for (const entity of this.dynamicEntities) {
      if (entity.isStatic() || entity.isSleeping()) {
        continue;
      }

      const speed = entity.velocity.length();
      const angularSpeed = Math.abs(entity.angularVelocity);

      if (speed < this.sleepVelocityThreshold && angularSpeed < this.sleepVelocityThreshold) {
        entity.timeSinceMovement += this.timeStep;

        if (entity.timeSinceMovement >= this.sleepThreshold) {
          entity.sleep();
          this.events.emitEntitySleep(entity);
        }
      } else {
        entity.timeSinceMovement = 0;
        if (entity.isSleeping()) {
          entity.wakeUp();
          this.events.emitEntityWake(entity);
        }
      }
    }
  }

  /**
   * Clears all entities from the world
   */
  public clear(): void {
    for (const entity of this.entities) {
      entity.positionBatch = null;
      this.events.emitEntityRemoved(entity);
    }
    this.positionBatch.dirty.clear();
    this.entities.clear();
    this.watchedRecords = [];
    this.watchedRecordsStale = false;
    this.syncRecords.clear();
    this.entitiesByUUID.clear();
    this.staticEntities.clear();
    this.dynamicEntities.clear();
    this.spatialPartition.clear();
    this.queryResults.clear();
    this.previousCollisions.clear();
    this.restingEntities.clear();
    this.activeEntities.length = 0;
  }

  /** Whether the collisions of an entity were left as they were in this step: a resting entity, or a static one. */
  private isUnchecked(entity: Entity): boolean {
    return this.restingEntities.has(entity) || (this.staticEntities.has(entity) && this.entities.has(entity));
  }

  private quantizeEntities(): void {
    for (const entity of this.dynamicEntities) {
      if (this.positionQuantizationStep !== null) {
        entity.position.x = this.quantizeValue(entity.position.x, this.positionQuantizationStep);
        entity.position.y = this.quantizeValue(entity.position.y, this.positionQuantizationStep);
      }
      if (this.velocityQuantizationStep !== null) {
        entity.velocity.x = this.quantizeValue(entity.velocity.x, this.velocityQuantizationStep);
        entity.velocity.y = this.quantizeValue(entity.velocity.y, this.velocityQuantizationStep);
      }
    }
  }

  private flushPositionChanges(): void {
    const batch = this.positionBatch;
    batch.active = false;
    if (batch.dirty.size === 0) {
      return;
    }
    for (const entity of batch.dirty) {
      entity.flushPositionChange();
    }
    batch.dirty.clear();
  }

  private quantizeValue(value: number, step: number): number {
    return Math.round(value / step) * step;
  }

  private refreshDynamicEntitiesInPartition(): void {
    const active = this.activeEntities;
    for (let i = 0; i < active.length; i++) {
      const entity = active[i]!;
      // Most entities do not move between two refreshes of a step: their cells are already right
      if (this.isSynced(entity)) continue;
      this.spatialPartition.update(entity);
      this.rememberSynced(entity);
    }
  }

  /**
   * Static entities do not move: rebuilding their bounds at every step is wasted work, and it is the larger part of the
   * step when a map has thousands of polygon obstacles. They are synchronized once, then again only if their position,
   * size or rotation was changed directly (`updateEntity` also forces it).
   *
   * This loop reads every static entity at every step, so it calls no function for those that did not change. Those with
   * `manualSync` leave it once synchronized.
   */
  private refreshEntitiesInPartition(): void {
    const resting = this.restingEntities;
    resting.clear();
    let restAllowed = this.restAllowed;
    this.restAllowed = true;
    if (this.watchedRecordsStale) {
      this.watchedRecords = this.watchedRecords.filter((record) => record.watched);
      this.watchedRecordsStale = false;
    }
    const records = this.watchedRecords;
    for (let i = 0; i < records.length; i++) {
      const record = records[i]!;
      const entity = record.entity;
      if (record.isStatic) {
        const position = entity.position;
        const capsule = entity.capsule;
        if (
          record.x === position.x
          && record.y === position.y
          && record.state === entity.state
          && record.invMass === entity.invMass
          && record.rotation === entity.rotation
          && record.width === entity.width
          && record.height === entity.height
          && record.radius === entity.radius
          && (capsule
            ? record.capsuleRadius === capsule.radius && record.capsuleHeight === capsule.height
            : record.capsuleRadius === -1 && record.capsuleHeight === -1)
          && record.synced
        ) continue;
      }
      if (entity.isStatic()) {
        if (this.isSynced(entity) && this.staticEntities.has(entity)) continue;
        // A static entity that appears or moves can reach resting entities: check all of them in this step
        restAllowed = false;
      } else if (this.isSynced(entity) && this.dynamicEntities.has(entity)) {
        if (entity.isSleeping()) resting.add(entity);
        continue;
      }
      this.syncEntity(entity);
      if (entity.manualSync && record.isStatic) this.unwatch(record);
    }
    if (!restAllowed) resting.clear();

    const active = this.activeEntities;
    active.length = 0;
    for (const entity of this.dynamicEntities) {
      if (!resting.has(entity)) active.push(entity);
    }
  }

  private createSyncRecord(entity: Entity): void {
    const record: SyncRecord = {
      entity,
      watched: true,
      synced: false,
      isStatic: false,
      state: 0,
      invMass: 0,
      x: 0,
      y: 0,
      rotation: 0,
      width: 0,
      height: 0,
      radius: 0,
      capsuleRadius: -1,
      capsuleHeight: -1,
    };
    this.syncRecords.set(entity, record);
    this.watchedRecords.push(record);
  }

  private unwatch(record: SyncRecord): void {
    record.watched = false;
    this.watchedRecordsStale = true;
  }

  /**
   * Whether the position, rotation and size of an entity are those of its last synchronization. A change of shape that
   * these values do not show must go through `updateEntity()`.
   */
  private isSynced(entity: Entity): boolean {
    const record = this.syncRecords.get(entity);
    return record !== undefined
      && record.synced
      && record.x === entity.position.x
      && record.y === entity.position.y
      && record.rotation === entity.rotation
      && record.width === entity.width
      && record.height === entity.height
      && record.radius === entity.radius
      && record.capsuleRadius === (entity.capsule?.radius ?? -1)
      && record.capsuleHeight === (entity.capsule?.height ?? -1);
  }

  private rememberSynced(entity: Entity): void {
    const record = this.syncRecords.get(entity);
    if (!record) return;
    record.synced = true;
    record.x = entity.position.x;
    record.y = entity.position.y;
    record.rotation = entity.rotation;
    record.width = entity.width;
    record.height = entity.height;
    record.radius = entity.radius;
    record.capsuleRadius = entity.capsule?.radius ?? -1;
    record.capsuleHeight = entity.capsule?.height ?? -1;
  }

  private syncEntityCollection(entity: Entity): void {
    if (entity.isStatic()) {
      this.dynamicEntities.delete(entity);
      this.staticEntities.add(entity);
    } else {
      this.staticEntities.delete(entity);
      this.dynamicEntities.add(entity);
    }
    const record = this.syncRecords.get(entity);
    if (record) {
      record.isStatic = this.staticEntities.has(entity);
      record.state = entity.state;
      record.invMass = entity.invMass;
      if (!record.isStatic && !record.watched) {
        // Drop the stale record first, so that the entity is not listed twice
        this.watchedRecords = this.watchedRecords.filter((other) => other !== record);
        record.watched = true;
        this.watchedRecords.push(record);
      }
    }
  }

  /**
   * Gets statistics about the world
   * 
   * @returns Statistics object
   */
  public getStats(): {
    totalEntities: number;
    dynamicEntities: number;
    staticEntities: number;
    sleepingEntities: number;
  } {
    let dynamic = 0;
    let static_ = 0;
    let sleeping = 0;

    for (const entity of this.entities) {
      if (entity.isStatic()) {
        static_++;
      } else {
        dynamic++;
      }
      if (entity.isSleeping()) {
        sleeping++;
      }
    }

    return {
      totalEntities: this.entities.size,
      dynamicEntities: dynamic,
      staticEntities: static_,
      sleepingEntities: sleeping,
    };
  }

  /**
   * Performs Continuous Collision Detection (CCD) for an entity
   * 
   * @param entity - Entity to check
   */
  /**
   * Updates entity tile position and triggers hooks
   * 
   * @param entity - Entity to update
   * @param previousPosition - Position before integration
   */
  private updateEntityTile(entity: Entity, previousPosition: Vector2): void {
    const oldTileX = Math.floor(previousPosition.x / this.tileWidth);
    const oldTileY = Math.floor(previousPosition.y / this.tileHeight);

    const newTileX = Math.floor(entity.position.x / this.tileWidth);
    const newTileY = Math.floor(entity.position.y / this.tileHeight);

    // Initialize currentTile if it's the first update (or if it was 0,0 by default)
    // We assume the entity starts in a valid tile or we sync it now
    if (entity.currentTile.x === 0 && entity.currentTile.y === 0 && (oldTileX !== 0 || oldTileY !== 0)) {
      entity.currentTile.set(oldTileX, oldTileY);
    }

    if (newTileX !== oldTileX || newTileY !== oldTileY) {
      // Check if can enter new tile
      if (!entity.checkCanEnterTile(newTileX, newTileY)) {
        // Prevent movement: revert to previous position
        // We also zero out velocity to stop momentum into the blocked tile
        entity.position.copyFrom(previousPosition);
        entity.velocity.set(0, 0);
        return;
      }

      // Trigger hooks
      entity.notifyLeaveTile(oldTileX, oldTileY);
      entity.currentTile.set(newTileX, newTileY);
      entity.notifyEnterTile(newTileX, newTileY);
    }
  }

  private performCCD(entity: Entity): void {
    // Simple CCD: Sweep against nearby static entities
    // We use the velocity * dt as the sweep vector
    // Note: This happens AFTER integration, so we are checking if the movement
    // that JUST happened caused tunneling.
    // Ideally CCD should happen BEFORE position update, or we re-integrate?
    // Standard approach:
    // 1. Integrate velocity
    // 2. Sweep from oldPos to newPos
    // 3. If hit, clamp position

    // Since we already integrated, we can reconstruct the motion:
    // delta = velocity * dt
    // But position is already updated.
    // Let's assume we want to prevent tunneling through static objects.

    // We need the previous position? Entity doesn't store it by default.
    // But we know velocity.
    // Let's approximate: sweep backwards? Or just check along the path.

    // Better: Check against potential colliders in the path.
    const dt = this.timeStep;
    const delta = entity.velocity.mul(dt);
    const dist = delta.length();

    if (dist < entity.radius) {
      // Moving slowly enough that discrete collision should catch it
      return;
    }

    // Calculate swept AABB
    const collider = createCollider(entity);
    if (!collider) return;

    const currentBounds = collider.getBounds();
    const originalBounds = currentBounds.translate(-delta.x, -delta.y);
    const sweptBounds = currentBounds.union(originalBounds);

    const nearby = this.spatialPartition.queryAABB(sweptBounds);
    let minTime = 1.0;
    let collision: SweepResult | null = null;

    for (const other of nearby) {
      if (other === entity || !other.isStatic()) continue;
      if (!entity.canCollideWith(other)) continue;

      // Sweep entity against other
      // We need to sweep from (pos - delta) to pos
      // Or equivalent: sweep other (static) against entity moving by -delta?
      // Let's use sweepEntities helper

      // We want to check if entity moving by 'delta' hits 'other'.
      // But entity is ALREADY at 'pos'.
      // So effectively we are checking if it hit something on the way.

      // Let's temporarily move entity back
      const originalPos = entity.position.clone();
      entity.position.subInPlace(delta);

      const hit = sweepEntities(entity, other, delta);

      // Restore position
      entity.position.copyFrom(originalPos);

      if (hit && hit.time < minTime) {
        minTime = hit.time;
        collision = hit;
      }
    }

    if (collision && minTime < 1.0) {
      // Clamp position to impact point
      // Move to impact point + small epsilon offset
      const correction = collision.normal.mul(0.001); // Epsilon
      entity.position.subInPlace(delta.mul(1 - minTime)).addInPlace(correction);

      // Kill velocity in normal direction
      const vn = entity.velocity.dot(collision.normal);
      if (vn < 0) {
        entity.velocity.subInPlace(collision.normal.mul(vn));
      }
    }
  }
}
