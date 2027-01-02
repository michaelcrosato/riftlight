import { BoxGeometry, GreaterDepth, Group, Matrix4, Mesh, MeshBasicNodeMaterial, type Object3D, type SkinnedMesh, Vector3 } from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { arcDecal, projectileMesh } from '../../riftlight/combat/visuals';
import { Animal } from '../animal/Animal';
import { lookLayerOf } from './lookLayer';
import { Silhouette } from './silhouette';

// What it looks like through a boss is e2e's (`riftlight`: the hero behind Vorgath); here: it is the
// body where the body is, in one draw, between the world and the hero.
const part = (name: string, size: number) => Object.assign(new Mesh(new BoxGeometry(size, size, size), new MeshBasicNodeMaterial()), { name });

describe('a body’s silhouette', () => {
  const body = new Group();
  const arm = new Group();
  const [torso, hand] = [part('Torso', 1), part('Hand', 0.2)];
  body.add(torso, arm);
  arm.add(hand);
  const s = new Silhouette(body);
  const meshes = s.object.children as SkinnedMesh[];

  it('is one mesh of every part, drawn once on each look layer, only where something is nearer, and hides nothing', () => {
    expect(meshes.map((m) => lookLayerOf(m as Object3D))).toEqual(['actors', 'environment']);
    expect(meshes[0]!.geometry).toBe(meshes[1]!.geometry);
    expect(meshes[0]!.geometry.attributes.position!.count).toBe(2 * 36);
    const m = meshes[0]!.material as MeshBasicNodeMaterial;
    expect([m.depthFunc, m.depthWrite, m.transparent, m.fog]).toEqual([GreaterDepth, false, false, false]);
    expect(meshes.some((x) => x.castShadow || x.frustumCulled)).toBe(false);
  });

  it('follows each part’s joint', () => {
    arm.position.set(3, 1, 0);
    arm.rotation.z = Math.PI / 2;
    body.position.set(10, 0, 5);
    body.updateMatrixWorld(true);
    s.object.updateMatrixWorld(true);
    const { geometry, skeleton } = meshes[0]!;
    skeleton.update();
    // a corner of the hand where the skin puts it, against where the hand itself is
    const { position, skinIndex } = geometry.attributes;
    const at = (i: number) => new Vector3().fromBufferAttribute(position as never, i).applyMatrix4(new Matrix4().fromArray(skeleton.boneMatrices!, skinIndex!.getX(i) * 16));
    const v = 36 + 7; // the hand's
    expect(skinIndex!.getX(v)).toBe(1);
    const i = hand.geometry.index!.getX(7);
    const own = new Vector3().fromBufferAttribute(hand.geometry.attributes.position as never, i).applyMatrix4(hand.matrixWorld);
    expect(at(v).distanceTo(own)).toBeLessThan(1e-5);
    expect(own.x, 'moved with its joint').toBeGreaterThan(12);
  });

  it('draws after the world and before the hero, what it holds included, which is no part of it', () => {
    const sword = part('sword', 0.5);
    hand.add(sword); // put in the hand once the silhouette is made
    s.over(body);
    expect(meshes.map((m) => m.renderOrder)).toEqual([1, 1]);
    expect([torso, hand, sword].map((m) => m.renderOrder)).toEqual([2, 2, 2]);
    expect(meshes[0]!.skeleton.bones).toHaveLength(2);
    s.dispose();
    // and what flies before the hero after them both, so it shows whole
    const orders = (o: Object3D) => {
      const out: number[] = [];
      o.traverse((m) => void ((m as Mesh).isMesh && out.push(m.renderOrder)));
      return out;
    };
    for (const fx of [arcDecal('cyan', 90, 1, 2), projectileMesh({ color: 'cyan', shape: 'bolt' } as never)]) expect(Math.min(...orders(fx))).toBeGreaterThanOrEqual(2);
  });
});

describe('the silhouette of a body that is one skin', () => {
  it('lies on it wherever it is and whatever it does, with its own bones and no geometry of its own', () => {
    const fox = new Animal('fox');
    const root = new Group();
    root.position.set(4, 0, -7);
    const s = new Silhouette(fox.object, { colors: ['night', 'sand'] });
    root.add(fox.object, s.over(fox.object).object);
    for (const sit of [0, 1]) {
      fox.want.sit = sit;
      for (let i = 0; i < 60; i++) fox.update(1 / 60, { x: 3, y: 0.5, z: 2 }, 1);
      root.updateMatrixWorld(true);
      const [cover] = s.object.children as SkinnedMesh[];
      expect(cover!.geometry).toBe(fox.mesh.geometry);
      for (const i of [0, 200, 900]) {
        const [a, b] = [fox.mesh, cover!].map((m) => m.getVertexPosition(i, new Vector3()).applyMatrix4(m.matrixWorld)) as [Vector3, Vector3];
        expect(a.distanceTo(b), `vertex ${i}, sit ${sit}`).toBeLessThan(1e-4);
      }
    }
    expect(s.object.children).toHaveLength(2);
    s.dispose();
    expect(s.object.parent).toBeNull();
    expect(() => fox.update(1 / 60, { x: 3, y: 0.5, z: 2 }, 1)).not.toThrow();
  });
});
