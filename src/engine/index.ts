// Public engine API. Games import from here, not from internal modules.
// First: from here on, `Math` is the same in every browser and in Node (math.ts).
export { cube, pow, sq } from './math';
export { Engine, optionsFromUrl, withUrlOptions, type EngineOptions, type Game, type GameContext, type HeadlessOptions, type SettingsPadButton } from './Engine';
export { ENGINE_VERSION } from './version';
export { inReach, type ReachOptions } from './reach';
export { findShot, type Shot, type ShotOptions, type ShotSubject } from './shot';
export {
  CAMERA_PRESETS,
  CameraRig,
  FirstPersonRig,
  FreeRig,
  OrthoRig,
  ThirdPersonRig,
  type CameraConfig,
  type CameraPreset,
  type CameraRigState,
} from './camera';
export {
  FILTERS,
  FILTER_IDS,
  FILTER_PRESETS,
  PALETTES,
  clampParam,
  defaultParams,
  filterParams,
  filterPresets,
  getFilter,
  type FilterContext,
  type FilterDef,
  type FilterGroup,
  type FilterParam,
  type FilterSpace,
} from './render/filters';
export {
  DEFAULT_PIXEL,
  LOOK_PRESETS,
  LOOK_TARGET_LABELS,
  PIXEL_PARAMS,
  PIXEL_PRESETS,
  cloneLook,
  defaultLook,
  filterOrder,
  filterPresetOf,
  lookFilters,
  lookFromFilters,
  lookPresetLabel,
  lookPresetName,
  lookPresetOf,
  looksEqual,
  normalizeLook,
  paramsOf,
  pixelsEqual,
  setLookLayer,
  type LayerLook,
  type Look,
  type LookFilter,
  type LookLayer,
  type LookTarget,
  type PixelLook,
} from './render/look';
export { loadModel, loadPack, loadPackIndex, type AssetReader, type Model } from './assets';
export {
  GAMEPAD_BUTTONS,
  HOST_CHORD,
  Input,
  MAX_PADS,
  PadPlayer,
  SWIPE_KEYS,
  TOUCH_KEY,
  TOUCHPAD_KEYS,
  TWIN_SECONDS,
  SHOUT,
  VOICE_KEYS,
  type ButtonEvent,
  type DualSenseInput,
  type GamepadLike,
  type InputDevice,
  type InputStart,
  type InputState,
  type KeyReader,
  type PadFrame,
  type Rumble,
  type SwipeDirection,
  type ShoutState,
  type VoiceInput,
} from './input';
export {
  CONTROL_LINES,
  Controls,
  GLYPH_SIZE,
  controlGlyph,
  controlName,
  keyCap,
  keyGlyph,
  keyName,
  padGlyph,
  padName,
  touchName,
  type Control,
  type ControlTable,
  type Glyph,
  type LineSource,
} from './controls';
export { FocusList, MENU_KEYS, MenuInput, ndcToHud, type FocusListState, type FocusRect, type FocusResult, type MenuDirection, type MenuEvent, type MenuKeys } from './ui/menu';
export { DEFAULT_DEBUG_KEYS, rebindDebugKeys, type DebugAction, type DebugKeyChanges, type DebugKeyMap, type DebugKeysOption } from './debugKeys';
export { BestResults, type BetterResult } from './best';
export { FPS_OPTIONS, MOTION_SENSITIVITY, PAD_GLYPHS, PIXEL_SIZES, QUALITY_OPTIONS, Settings, VOICE_SENSITIVITY, type PadGlyphs, type PlayerSettings, type SettingsHost } from './settings';
export { SETTINGS_LINES, type SettingsFeatures } from './ui/settingsMenu';
export { disposeObject } from './lifecycle';
export { restWhileHidden } from './render/sight';
export {
  type AudioBus,
  type AudioLevels,
  AudioManager,
  PLAYGROUND_SONG,
  SFX,
  noteFrequency,
  type AudioSettings,
  type HeardSound,
  type HubVolumes,
  type Instrument,
  type PlayOptions,
  type SfxName,
  type Song,
  type SoundDef,
  spatialize,
  type Listener,
  type Spatial,
  type SpatialOptions,
  type Voice,
  type VoiceSettings,
  type VolumeChannel,
  type Wave,
} from './audio';
export { PARTICLES, Particles, type BurstOptions, type ParticlePreset, type ParticlePresetName } from './particles';
export { Hud, hudPlace, type HudAnchor, type HudColor, type HudOptions, type LegendItem, type MarkerOptions } from './hud/Hud';
export { drawDeviceText, surfaceScale, textWidthPx } from './hud/deviceText';
export { wrapText } from './hud/wrap';
export { clusters, drawText, fontCase, GLYPH_H, GLYPH_W, noteText, pixelCovers, setTextLocale, textLocale, textWidth } from './animation/font';
export {
  blockJson,
  chooseLanguage,
  HUB_LANGUAGES,
  Lang,
  langFor,
  languageName,
  lineWidth,
  pageBlock,
  pageLanguageSources,
  pieces,
  PLURAL_FORMS,
  type LangOptions,
  type LanguageSources,
  type Line,
  type LineList,
  type LineValues,
  type PluralForm,
  type Translation,
  type Translations,
} from './lang/lang';
export {
  challengeProblems,
  headSession,
  HUB_COLORS,
  HUB_PACKETS,
  hubEvents,
  HubSession,
  standingsProblem,
  validResult,
  type HeadSession,
  type HubCard,
  type HubClient,
  type HubEvent,
  type HubFinish,
  type HubHost,
  type HubInfo,
  type HubLimits,
  type HubMode,
  type HubPhase,
  type HubPlay,
  type HubPlayer,
  type HubResult,
  type HubWay,
  type JoinOptions,
} from './hub/session';
export { LocalClient, LocalHub, type LocalHubOptions } from './hub/local';
export {
  type DualSenseFlags,
  type HubDualSenseSource,
  HubSettings,
  type HubSettingsSource,
  type HubSettingsValues,
  hubSettingsSource,
  type TriggerEffect,
  type TriggerSide,
} from './hub/settings';
export { DualSense, type DualSenseSent } from './hub/dualsense';
export { Microphone } from './hub/microphone';
export { playBegan } from './hub/play';
export { lerpAngle, RemoteClock, type RemoteClockOptions, RemoteTrack, type RemoteTrackOptions } from './hub/track';
export { DEFAULT_TOUCH_BUTTONS, HUB_WAKE, hubTouchButtons, touchButtonAt, TouchControls, type TouchButton, type TouchButtonState, type TouchControlsOptions, type TouchCorner, type TouchStick } from './TouchControls';
export { PALETTE, type PaletteColor } from './palette';
export { RESOLUTIONS, type AspectMode, type Framing, type Resolution, type Viewport } from './framing';
export type { QualityLevel, QualityOption, QualitySettings } from './quality';
export { preloadModels } from './assets';
export { mergeStaticMeshes, type MergeOptions } from './render/merge';
export {
  DEFAULT_TEXEL,
  MODEL_FAMILIES,
  MODEL_LIBRARY,
  ModelCatalog,
  ModelError,
  around,
  boxFrame,
  buildModel,
  checkModel,
  gridOf,
  model,
  rowOf,
  scatterOf,
  type Binding as ModelBinding,
  type ColliderData as ModelCollider,
  type ModelBuild,
  type ModelCheck,
  type ModelDef,
  type ModelLight,
  type ModelLightRequest,
  type ModelOptions,
  type ModelPack,
  type PackIndex,
  type PackIndexEntry,
  type Part as ModelPart,
  type Provenance as ModelProvenance,
} from './model';
export { addModelColliders } from './model/physics';
export { animalParts, ringed, type AnimalSpec, type BodyRing, type LimbSpec, type SidePoint } from './model/animalParts';
export { Animal, type AnimalOptions, type AnimalPose, type AnimalState, type Gait } from './animal/Animal';
export { floorBelow, type FloorOptions } from './animal/floor';
export { modelSheet, type ModelSheet, type ModelSheetOptions } from './model/sheet';
export {
  TEXTURE_FAMILIES,
  TEXTURE_LIBRARY,
  TextureCatalog,
  TextureError,
  bakeTexture,
  hudSprite,
  meanColour,
  spriteSheet,
  textureDef,
  textureMap,
  validateTexture,
  type BakedTexture,
  type TextureCheck,
  type TextureDef,
  type Layer as TextureLayer,
} from './texture';
export { textureSheet, type TextureSheet, type TextureSheetOptions } from './texture/sheet';
export { Catalog, groupVariants, searchDefs, variantName, type CatalogEntry, type SearchOptions, type VariantGroup } from './catalog';
export { Physics, RAPIER, FIXED_DT, Trigger, type BoxOptions, type PhysicsState, type TriggerOptions, type TriggerShape } from './physics/Physics';
export { CharacterController, type CharacterOptions, type CharacterAnim } from './physics/CharacterController';
export { Movers, orbit, pendulum, type KinematicBody, type Mover, type MoverOptions } from './physics/movers';
export { ForceFields, explode, type ExplosionOptions, type Field, type FieldOptions } from './physics/forces';
export { fractureBox, seeded, type Chunk, type FractureOptions } from './physics/fracture';
export { VerletBody, clothGrid, ropeLine, softBlob, type ClothOptions, type VerletOptions } from './physics/verlet';
export { chain, hingeDoor, ropeBridge, seesaw, springPad, type BridgeOptions, type Built, type ChainOptions, type DoorOptions, type SeesawOptions, type SpringPadOptions } from './physics/joints';
export { InstancedBodies, type InstancedBodiesOptions, type InstancedShape } from './physics/InstancedBodies';
export { Breakables, type Breakable, type BreakableOptions, type Crumble, type CrumbleOptions } from './physics/breakable';
export { RopeMesh, SoftMesh } from './render/softMesh';
export { beltMaterial, type BeltMaterial } from './render/belt';
export { RippleField, WAVES_CALM, WAVES_CHOPPY, waterHeight, type RippleOptions, type Wave as WaterWave } from './physics/water';
export { Floaters, type FloaterOptions } from './physics/buoyancy';
export { Ragdoll, type RagdollOptions, type RagdollPart } from './physics/ragdoll';
export { NavGrid, type NavGridOptions } from './ai/navgrid';
export { turnBetween, Walker, type WalkerOptions, type WalkerState } from './ai/walker';
export { Boids, type BoidOptions } from './ai/boids';
export { BulletPool, emitter, type Emitter, type Pattern, type PatternDef, type Team } from './ai/bullets';
export { BehaviorTree, bt, BtNode, type Status as BtStatus, type TraceRow } from './ai/behavior';
export { shotFov, Timeline, type CameraKey, type CameraShot, type Cue, type Line as TimelineLine, type TimelineOptions } from './cinematic/timeline';
export { Vehicle, type DriveInput, type VehicleOptions } from './physics/vehicle';
export { Rewind, type RewindOptions } from './physics/rewind';
export { GpuSwarm, type GpuSwarmOptions } from './render/gpuSwarm';
export { RenderView, SCREEN_LAYER, type RenderViewOptions } from './render/renderView';
export { Mirror, type MirrorOptions } from './render/mirror';
export type { View } from './render/view';
export { bayer4, crystalMaterial, forceFieldMaterial, hologramMaterial, lavaMaterial, marbleMaterial, woodMaterial, type ShaderOptions } from './render/shaders';
export { createNoise, type FbmOptions, type Noise } from './procgen/noise';
export { Terrain, TERRAIN_BANDS, type ErosionOptions, type TerrainBand, type TerrainOptions } from './procgen/terrain';
export { patternTiles, Wfc, type PatternTile, type WfcOptions, type WfcTile } from './procgen/wfc';
export { expand, PLANTS, turtle, type Branch, type Leaf, type LRule, type LSystemDef, type TurtleOptions } from './procgen/lsystem';
export { MAX_WAVES, WaterSurface, type WaterOptions } from './render/water';
export { Precipitation, type PrecipitationKind, type PrecipitationOptions } from './render/precipitation';
export { type Impact, type ImpactName, type ImpactOptions, IMPACTS } from './impact';
export { Silhouette, type SilhouetteOptions } from './render/silhouette';
export { paintSky, PaintedSky, SKY_LANDS, type PaintedSkyOptions, type PaintedSkySettings, type SkyLand, type SkyLandOptions } from './render/paintedSky';
export { MOODS, MOOD_NAMES, mixMoods, type Mood, type MoodGrade } from './render/mood';
export { applySky, groundFog, skyAt, type SkyState } from './render/sky';
export { GrassField, MAX_PUSHERS, type GrassOptions } from './render/grass';
export { WindUniforms, swayMaterial, swayObject, type SwayOptions } from './render/sway';
export { Trail, type TrailOptions } from './render/trail';
export { DECAL_SHAPES, Decals, type DecalOptions, type DecalShape } from './render/decals';
export { drawSheet, SpriteBatch, type SpriteOptions, type SpriteSheet } from './render/sprites';
export {
  PlatformerCharacter,
  type JumpKind,
  type MoveInput,
  type MoveState,
  type PlatformerOptions,
} from './character/PlatformerCharacter';
export { KEYMAP, readMoveInput } from './character/controls';
export { PixelRenderer, NO_WEBGPU, type BackendName, type CapturedFrame, type EdgeSettings, type RenderMode } from './render/PixelRenderer';
export type { GpuMemory } from './render/bookkeeping';
export { ContactShadow } from './render/ContactShadow';
export {
  ScreenFx,
  TRANSITIONS,
  type FlashOptions,
  type ScreenFxState,
  type ShockwaveOptions,
  type TransitionKind,
  type TransitionOptions,
} from './render/screenFx';
export { CameraShake, type ShakeState } from './shake';
export { EASES, Tweens, ease, type Ease, type EaseName, type Tween, type TweenOptions } from './tween';
export { hashString, Rng } from './random';
export type { InputFrame, Recording } from './replay';
export type { Snapshot } from './snapshot';
export type { ClockState } from './clock';
export {
  FLICKER_PRESETS,
  LightPool,
  flicker,
  type FlickerPreset,
  type LightHandle,
  type LightPoolOptions,
  type LightPoolStats,
  type LightRequestOptions,
} from './render/lights';
export { glowMaterial, pixelTexture, toonMaterial, toonify, toonGradient, TOON_BANDS, type ToonMaterialOptions } from './render/toon';
export {
  analyzeClip,
  compileClip,
  compileClips,
  gaitClip,
  gaitPartners,
  LegStepper,
  mirror,
  placeFeet,
  renderCurves,
  renderSheet,
  sampleClip,
  SpringChain,
  Squash,
  twoBoneIK,
  validateClip,
  type ClipDef,
  type ClipReport,
  type Foot,
  type FootGoal,
  type GaitSpec,
  type Key,
  type LegDef,
  type LegStepperOptions,
  type Pose,
  type RigSpec,
  type SheetImage,
  type SpringChainOptions,
  type SpringChainState,
} from './animation';
