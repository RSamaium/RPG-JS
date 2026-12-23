import { clear, testing } from '@rpgjs/testing'
import { defineModule } from '@rpgjs/common'
import { afterEach, expect, test } from 'vitest'
import { ATK, MAXHP, type RpgPlayer } from '../src'

const server = defineModule<any>({
   maps: [{
      id: 'map',
      file: '',
      events: [{
         x: 50,
         y: 50,
         event: {
            onInit(this: any) {
               this.initializeDefaultStats()
               this.param[MAXHP] = 100
               this.hp = 100
            },
         },
      }],
   }],
   player: {
      async onConnected(player: RpgPlayer) {
         player.initializeDefaultStats()
         await player.changeMap('map', { x: 1, y: 1 })
      },
   },
})

afterEach(() => clear())

test('the attack parameter of a fighter counts even when its opponent has none', async () => {
   const fixture = await testing([{ server, client: {} } as any])
   const attacker = await (await fixture.createClient()).waitForMapChange('map')
   const target = attacker.getCurrentMap()!.getEvents()[0]
   attacker.addParameter(ATK, { start: 40, end: 40 })
   expect(Object.keys(target.parameters)).not.toContain(ATK)

   target.applyDamage(attacker)

   expect(target.hp).toBeLessThan(100)
})
