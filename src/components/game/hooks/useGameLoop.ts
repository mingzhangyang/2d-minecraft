import { useEffect, useRef } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import { soundEngine } from '../../../utils/SoundEngine';
import { MAX_DURABILITY, PLACE_REPEAT_TICKS, TILE_SIZE, WORLD_HEIGHT, WORLD_WIDTH } from '../constants';
import { AnimalType, BlockType } from '../types';
import type { FurnaceData } from '../types';
import { drawGame } from '../render/drawGame';
import type { GameState, InventoryStack, Rect } from '../runtime';
import { grantCocoaStarterKit } from '../runtime';
import { isTransparentBlock } from '../constants';
import { checkCollisionAgainstWorld } from '../update/collisionUtils';
import { updateGame } from '../update/updateGame';
import { handleInteract as _handleInteract } from '../update/playerInteractions';
import { saveGame, loadGame } from '../persistence';
import { disposeWorldStreaming } from '../world';
import { areDebugControlsEnabled, DEBUG_FORCE_DEATH_KEY, isDebugShortcutModifier } from '../debugShortcuts';
import { releaseHeldGameInput, shouldAdvanceGame } from './gameLoopPause';
import { createFixedTimestep } from './fixedTimestep';

type SetState<T> = Dispatch<SetStateAction<T>>;
type GameStats = { health: number; hunger: number; daysPlayed: number };

type UseGameLoopParams = {
  canvasRef: MutableRefObject<HTMLCanvasElement | null>;
  gameState: MutableRefObject<GameState>;
  isPaused: boolean;
  /** Stacks on the cursor and in the crafting grid. Must read live values: only the first one passed is used. */
  getHeldStacks: () => (InventoryStack | null)[];
  setShowControls: SetState<boolean>;
  setShowHotbar: SetState<boolean>;
  setIsInventoryOpen: SetState<boolean>;
  setFurnaceUI: SetState<FurnaceData | null>;
  setOpenFurnaceId: SetState<string | null>;
  setStats: SetState<GameStats>;
  setInventory: SetState<Record<number, number>>;
  setDurability: SetState<Record<number, number>>;
  setDiscoveredItems: SetState<Record<number, boolean>>;
  setIsDead: SetState<boolean>;
  setAutoRespawn: SetState<boolean>;
};

export const useGameLoop = ({
  canvasRef,
  gameState,
  isPaused,
  getHeldStacks,
  setShowControls,
  setShowHotbar,
  setIsInventoryOpen,
  setFurnaceUI,
  setOpenFurnaceId,
  setStats,
  setInventory,
  setDurability,
  setDiscoveredItems,
  setIsDead,
  setAutoRespawn,
}: UseGameLoopParams) => {
  // The animation loop is mounted once; read the current orientation gate
  // without tearing down the simulation or reloading the save on rotation.
  const pausedRef = useRef(isPaused);
  pausedRef.current = isPaused;

  useEffect(() => {
    if (isPaused) releaseHeldGameInput(gameState.current);
  }, [isPaused, gameState]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let animationFrameId: number;
    let stepCount = 0;
    const takeSteps = createFixedTimestep(performance.now());
    let wasPaused = false;
    let showDebug = false;
    let fpsFrameCount = 0;
    let lastFpsTime = performance.now();
    let currentFps = 0;
    const debugControlsEnabled = areDebugControlsEnabled();
    const state = gameState.current;
    // Tracked UI state — only push to React when values actually change
    let prevIsDead = state.isDead;
    let prevAutoRespawn = state.autoRespawn;

    // Try to load a saved game; fall back to spawn-point Y
    const loaded = loadGame(state);
    if (!loaded) {
      for (let y = 0; y < WORLD_HEIGHT; y++) {
        const block = state.world[Math.floor(state.player.x / TILE_SIZE)][y];
        if (!isTransparentBlock(block)) {
          state.player.y = (y - 2) * TILE_SIZE;
          break;
        }
      }
    }
    // Always ensure Cocoa tools are present even when loading older saves.
    grantCocoaStarterKit(state.player, state.discoveredItems);
    // Force one initial UI sync so inventory/discovered items are visible immediately.
    state.invChanged = true;

    // Auto-save every 30 seconds
    const autoSaveInterval = setInterval(() => saveGame(state, getHeldStacks()), 30_000);

    // Save on page unload
    const handleBeforeUnload = () => saveGame(state, getHeldStacks());
    window.addEventListener('beforeunload', handleBeforeUnload);

    // React may run state updaters late or twice, so items are returned here,
    // outside any updater.
    const setInventoryOpen = (open: boolean) => {
      if (state.isInventoryOpen && !open) {
        window.dispatchEvent(new CustomEvent('closeInventory'));
      }
      state.isInventoryOpen = open;
      setIsInventoryOpen(open);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (pausedRef.current) return;
      soundEngine.init();
      if (e.repeat) return;
      state.keys[e.code] = true;

      if (debugControlsEnabled && isDebugShortcutModifier(e)) {
        const key = e.key.toLowerCase();
        if (key === DEBUG_FORCE_DEATH_KEY) {
          state.isDead = true;
        }
        if (key === 'r') {
          state.autoRespawn = !state.autoRespawn;
        }
        if (key === 'f') {
          state.player.isFlying = !state.player.isFlying;
          if (state.player.isFlying) {
            state.player.health = Math.max(1, state.player.health - 2);
          }

          if (state.selectedBlock === BlockType.DIRT) {
            state.player.inventory[BlockType.DIRT] = 0;
            state.invChanged = true;
            window.dispatchEvent(new CustomEvent('clearDirt'));
          }
        }
      }
      if (e.key.toLowerCase() === 'c') {
        setShowControls(prev => !prev);
      }
      if (e.key.toLowerCase() === 'h') {
        setShowHotbar(prev => !prev);
      }
      if (debugControlsEnabled && e.code === 'Backquote') {
        showDebug = !showDebug;
      }
      if (e.code === 'KeyI' || e.code === 'KeyE' || e.key.toLowerCase() === 'i' || e.key.toLowerCase() === 'e') {
        setInventoryOpen(!state.isInventoryOpen);
      } else if (e.code === 'Escape' || e.key === 'Escape') {
        setInventoryOpen(false);
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      state.keys[e.code] = false;
    };

    const handleMouseMove = (e: MouseEvent) => {
      if (pausedRef.current) return;
      const rect = canvas.getBoundingClientRect();
      state.mouse.x = e.clientX - rect.left;
      state.mouse.y = e.clientY - rect.top;
    };

    const handleMouseDown = (e: MouseEvent) => {
      if (pausedRef.current) return;
      soundEngine.init();
      const rect = canvas.getBoundingClientRect();
      state.mouse.x = e.clientX - rect.left;
      state.mouse.y = e.clientY - rect.top;

      const isRightClick = e.button === 2 || (e.button === 0 && e.shiftKey);
      const isLeftClick = e.button === 0 && !e.shiftKey;

      if (isLeftClick) state.mouse.leftDown = true;
      if (isRightClick) {
        state.mouse.rightDown = true;
        // The click acts right away below; the held-button repeat waits its turn.
        state.actionCooldown = PLACE_REPEAT_TICKS;
      }

      handleInteract(isRightClick ? 2 : 0);
    };

    const handleMouseUp = (e: MouseEvent) => {
      const isRightClick = e.button === 2 || (e.button === 0 && e.shiftKey);
      const isLeftClick = e.button === 0 && !e.shiftKey;

      if (isLeftClick) state.mouse.leftDown = false;
      if (isRightClick) state.mouse.rightDown = false;

      if (e.button === 0) {
        state.mouse.leftDown = false;
        state.mouse.rightDown = false;
      }
    };

    const handleContextMenu = (e: MouseEvent) => e.preventDefault();

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    canvas.addEventListener('mousemove', handleMouseMove);
    canvas.addEventListener('mousedown', handleMouseDown);
    window.addEventListener('mouseup', handleMouseUp);
    canvas.addEventListener('contextmenu', handleContextMenu);

    const checkCollision = (rect: { x: number; y: number; width: number; height: number }, animalType?: AnimalType) =>
      checkCollisionAgainstWorld(rect, state.world, animalType);

    const isIntersecting = (r1: Rect, r2: Rect) => {
      return !(
        r2.x >= r1.x + r1.width ||
        r2.x + r2.width <= r1.x ||
        r2.y >= r1.y + r1.height ||
        r2.y + r2.height <= r1.y
      );
    };

    const interactSetters = {
      setFurnaceUI,
      setOpenFurnaceId,
      setIsInventoryOpen: (value: boolean) => setIsInventoryOpen(value),
    };
    const handleInteract = (button: number) =>
      _handleInteract(button, state, isIntersecting, interactSetters);


    const update = () => {
      updateGame({
        canvas,
        state,
        setFurnaceUI,
        checkCollision,
        isIntersecting,
        handleInteract,
      });
    };

    const draw = () => {
      drawGame({ canvas, ctx, state });
    };
    const loop = (now: number) => {
      const paused = pausedRef.current;
      if (paused && !wasPaused) releaseHeldGameInput(state);
      wasPaused = paused;
      const isSlowMo =
        debugControlsEnabled &&
        state.keys['KeyV'] &&
        (state.keys['AltLeft'] || state.keys['AltRight']) &&
        (state.keys['ShiftLeft'] || state.keys['ShiftRight']);
      
      // Run the simulation at a fixed rate, however often the display refreshes.
      // Slow motion advances only every fourth step.
      let statsDue = false;
      for (let steps = takeSteps(now); steps > 0; steps--) {
        stepCount++;
        if (shouldAdvanceGame(paused, isSlowMo, stepCount)) {
          update();
        }
        if (state.tick % 5 === 0) statsDue = true;
      }
      
      draw();

      // FPS tracking
      fpsFrameCount++;
      if (now - lastFpsTime >= 500) {
        currentFps = Math.round(fpsFrameCount * 1000 / (now - lastFpsTime));
        fpsFrameCount = 0;
        lastFpsTime = now;
      }

      // Debug overlay (toggle with ` key)
      if (showDebug) {
        ctx.save();
        ctx.fillStyle = 'rgba(0,0,0,0.65)';
        ctx.fillRect(8, 8, 140, 48);
        ctx.fillStyle = '#00ff88';
        ctx.font = '13px monospace';
        ctx.fillText(`FPS: ${currentFps}`, 14, 26);
        ctx.fillText(`Entities: ${state.animals.length}  Items: ${state.droppedItems.length}`, 14, 46);
        ctx.restore();
      }

      // Add a visual indicator for slow motion
      if (isSlowMo) {
        const canvas = canvasRef.current;
        if (canvas) {
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.fillStyle = 'rgba(0, 150, 255, 0.1)';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.fillStyle = 'rgba(255, 255, 255, 0.5)';
            ctx.font = '20px monospace';
            ctx.fillText('SLOW MOTION', 20, 120);
          }
        }
      }
      
      if (statsDue) {
        setStats(prev => {
          const daysPlayed = Math.floor(state.tick / 7200);
          if (prev.health !== state.player.health || prev.hunger !== state.player.hunger || prev.daysPlayed !== daysPlayed) {
            return { health: state.player.health, hunger: state.player.hunger, daysPlayed };
          }
          return prev;
        });
      }

      // Check for durability resets
      for (const [typeStr, count] of Object.entries(state.player.inventory)) {
        const type = parseInt(typeStr);
        if ((count as number) > 0 && state.player.durability[type] === 0 && MAX_DURABILITY[type]) {
          state.player.durability[type] = MAX_DURABILITY[type];
          state.invChanged = true;
        }
      }

      if (state.invChanged) {
        setInventory({ ...state.player.inventory });
        setDurability({ ...state.player.durability });
        setDiscoveredItems({ ...state.discoveredItems });
        state.invChanged = false;
      }

      if (state.isDead !== prevIsDead) {
        prevIsDead = state.isDead;
        setIsDead(state.isDead);
      }

      if (state.autoRespawn !== prevAutoRespawn) {
        prevAutoRespawn = state.autoRespawn;
        setAutoRespawn(state.autoRespawn);
      }

      animationFrameId = requestAnimationFrame(loop);
    };

    loop(performance.now());

    return () => {
      disposeWorldStreaming(state.world);
      cancelAnimationFrame(animationFrameId);
      clearInterval(autoSaveInterval);
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      canvas.removeEventListener('mousemove', handleMouseMove);
      canvas.removeEventListener('mousedown', handleMouseDown);
      window.removeEventListener('mouseup', handleMouseUp);
      canvas.removeEventListener('contextmenu', handleContextMenu);
    };
  }, []);

};
