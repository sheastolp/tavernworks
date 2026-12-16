// A tiny Bedrock test world for Rosin's Minecraft player (CI only).
// It runs Dragonfly, builds a few trees, a stone patch with ores and a bed
// near spawn, and prints one JSON line per thing that happens, so the tests
// can check what Rosin actually did. Commands come in on stdin, one per line:
//
//	mob <zombie|cow> <dx> <dz>   put a stand-in mob near spawn
//	food <n>                     set Rosin's hunger
//	hurt <n>                     hurt Rosin by n half-hearts
//	say <text>                   chat from "Sheamus"
//	night | day                  set the time
//	inv                          print Rosin's inventory
//	pos                          print Rosin's position
//
// It never saves anything to disk.
package main

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"github.com/sandertv/go-raknet"
	"github.com/sandertv/gophertunnel/minecraft"
	"log/slog"
	"net"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/df-mc/dragonfly/server"
	"github.com/df-mc/dragonfly/server/block"
	"github.com/df-mc/dragonfly/server/block/cube"
	"github.com/df-mc/dragonfly/server/entity"
	"github.com/df-mc/dragonfly/server/item"
	"github.com/df-mc/dragonfly/server/player"
	"github.com/df-mc/dragonfly/server/world"
	"github.com/go-gl/mathgl/mgl64"
)

var outMu sync.Mutex

func emit(ev string, kv ...any) {
	m := map[string]any{"ev": ev}
	for i := 0; i+1 < len(kv); i += 2 {
		m[kv[i].(string)] = kv[i+1]
	}
	b, _ := json.Marshal(m)
	outMu.Lock()
	fmt.Println(string(b))
	outMu.Unlock()
}

// mobType is a stand-in mob: it shows up to the client as a real zombie or
// cow, never moves, and goes away after three hits. A zombie hits back.
type mobType struct{ id string }

func (t mobType) Open(tx *world.Tx, h *world.EntityHandle, d *world.EntityData) world.Entity {
	return entity.Open(tx, h, d)
}
func (t mobType) EncodeEntity() string { return t.id }
func (t mobType) BBox(world.Entity) cube.BBox {
	return cube.Box(-0.3, 0, -0.3, 0.3, 1.9, 0.3)
}
func (t mobType) DecodeNBT(map[string]any, *world.EntityData) {}
func (t mobType) EncodeNBT(*world.EntityData) map[string]any  { return nil }

var (
	hitsMu  sync.Mutex
	hits    = map[string]int{}
	lastHit = map[string]time.Time{}
)

func zombieTick(e *entity.Ent, tx *world.Tx) {
	for pl := range tx.Players() {
		p := pl.(*player.Player)
		if p.Position().Sub(e.Position()).Len() < 2.5 {
			k := e.H().UUID().String()
			hitsMu.Lock()
			ok := time.Since(lastHit[k]) > 2*time.Second
			if ok {
				lastHit[k] = time.Now()
			}
			hitsMu.Unlock()
			if ok {
				p.Hurt(2, entity.AttackDamageSource{Attacker: e})
				emit("mobhit", "mob", "zombie")
			}
		}
	}
}

type handler struct {
	player.NopHandler
}

func (handler) HandleAttackEntity(ctx *player.Context, e world.Entity, _, _ *float64, _ *bool) {
	id := e.H().Type().EncodeEntity()
	k := e.H().UUID().String()
	hitsMu.Lock()
	hits[k]++
	n := hits[k]
	hitsMu.Unlock()
	emit("attack", "mob", id, "hits", n)
	if n >= 3 {
		tx := ctx.Tx
		tx.RemoveEntity(e)
		_ = e.H().Close()
		if id == "minecraft:cow" {
			ctx.Player().Inventory().AddItem(item.NewStack(item.Beef{}, 2))
		}
		emit("killed", "mob", id)
	}
}
func (handler) HandleBlockBreak(ctx *player.Context, pos cube.Pos, drops *[]item.Stack, _ *int) {
	name, _ := ctx.Tx.Block(pos).EncodeBlock()
	emit("break", "block", name, "x", pos.X(), "y", pos.Y(), "z", pos.Z(), "drops", len(*drops))
}
func (handler) HandleBlockPlace(ctx *player.Context, pos cube.Pos, b world.Block) {
	name, _ := b.EncodeBlock()
	emit("place", "block", name, "x", pos.X(), "y", pos.Y(), "z", pos.Z())
}
func (handler) HandleItemConsume(ctx *player.Context, it item.Stack) {
	name, _ := it.Item().EncodeItem()
	emit("eat", "item", name)
}
func (handler) HandleChat(ctx *player.Context, msg *string) {
	emit("chat", "from", ctx.Player().Name(), "msg", *msg)
}
func (handler) HandleSleep(ctx *player.Context, _ *bool) { emit("sleep") }
func (handler) HandleDeath(p *player.Player, _ world.DamageSource, _ *bool) {
	emit("death", "name", p.Name())
}
func (handler) HandleQuit(p *player.Player) { emit("quit", "name", p.Name()) }

func main() {
	addr := "127.0.0.1:19132"
	if len(os.Args) > 1 {
		addr = os.Args[1]
	}
	log := slog.New(slog.NewTextHandler(os.Stderr, &slog.HandlerOptions{Level: logLevel()}))
	conf := server.DefaultConfig()
	conf.Network.Address = addr
	conf.Server.AuthEnabled = false
	conf.World.SaveData = false
	conf.Players.SaveData = false
	conf.World.Folder = os.TempDir() + "/rosin-bedrock-world"
	c, err := conf.Config(log)
	if err != nil {
		panic(err)
	}
	// Newer Dragonfly listens over NetherNet only. Rosin joins servers over RakNet, like a real Bedrock server, so
	// listen there instead.
	c.Listeners = []func(server.Config) (server.Listener, error){func(sc server.Config) (server.Listener, error) {
		return server.ListenNetwork(sc, rakNet{}, addr)
	}}
	srv := c.New()
	srv.CloseOnProgramEnd()
	w := srv.World()
	w.StopTime()
	w.SetTime(1000)

	var spawn cube.Pos
	var ground int
	w.Do(func(tx *world.Tx) {
		spawn = w.Spawn()
		ground = tx.HighestBlock(spawn.X(), spawn.Z())
		spawn = cube.Pos{spawn.X(), ground + 1, spawn.Z()}
		w.SetSpawn(spawn)
		oak := block.Log{Wood: block.OakWood()}
		leaves := block.Leaves{Type: block.OakLeaves(), Persistent: true}
		tree := func(x, z int) {
			for dy := 1; dy <= 4; dy++ {
				tx.SetBlock(cube.Pos{x, ground + dy, z}, oak, nil)
			}
			for dx := -1; dx <= 1; dx++ {
				for dz := -1; dz <= 1; dz++ {
					for dy := 4; dy <= 5; dy++ {
						p := cube.Pos{x + dx, ground + dy, z + dz}
						if _, isLog := tx.Block(p).(block.Log); !isLog {
							tx.SetBlock(p, leaves, nil)
						}
					}
				}
			}
		}
		sx, sz := spawn.X(), spawn.Z()
		tree(sx+5, sz)
		tree(sx+5, sz+4)
		tree(sx-5, sz+3)
		// A stone patch with ores, set into the ground to the north.
		for x := -2; x <= 2; x++ {
			for z := -2; z <= 2; z++ {
				for dy := -2; dy <= 0; dy++ {
					tx.SetBlock(cube.Pos{sx + x, ground + dy, sz - 7 + z}, block.Stone{}, nil)
				}
			}
		}
		tx.SetBlock(cube.Pos{sx + 1, ground, sz - 6}, block.CoalOre{}, nil)
		tx.SetBlock(cube.Pos{sx - 1, ground, sz - 8}, block.IronOre{}, nil)
		tx.SetBlock(cube.Pos{sx + 2, ground - 1, sz - 7}, block.IronOre{}, nil)
		tx.SetBlock(cube.Pos{sx + 2, ground - 1, sz - 9}, block.IronOre{}, nil)
		tx.SetBlock(cube.Pos{sx + 2, ground - 1, sz - 5}, block.IronOre{}, nil)
	}).Wait(context.Background())
	emit("ready", "x", spawn.X(), "y", ground+1, "z", spawn.Z())

	srv.Listen()
	go commands(srv, w, spawn, ground)
	for p := range srv.Accept() {
		p.Handle(handler{})
		emit("join", "name", p.Name())
	}
}

func commands(srv *server.Server, w *world.World, spawn cube.Pos, ground int) {
	sc := bufio.NewScanner(os.Stdin)
	for sc.Scan() {
		f := strings.Fields(sc.Text())
		if len(f) == 0 {
			continue
		}
		arg := func(i int) int {
			if i < len(f) {
				n, _ := strconv.Atoi(f[i])
				return n
			}
			return 0
		}
		w.Do(func(tx *world.Tx) {
			var players []*player.Player
			for p := range srv.Players(tx) {
				players = append(players, p)
			}
			switch f[0] {
			case "mob":
				id := "minecraft:" + f[1]
				// Next to the player, wherever it has walked to (or by the spawn point when nobody is on).
				pos := mgl64.Vec3{float64(spawn.X()+arg(2)) + 0.5, float64(ground + 1), float64(spawn.Z()+arg(3)) + 0.5}
				if len(players) > 0 {
					v := players[0].Position()
					pos = mgl64.Vec3{v.X() + float64(arg(2)), v.Y(), v.Z() + float64(arg(3))}
				}
				cfg := entity.StationaryBehaviourConfig{}
				if f[1] == "zombie" {
					cfg.Tick = zombieTick
				}
				tx.AddEntity(world.EntitySpawnOpts{Position: pos}.New(mobType{id}, cfg))
				emit("mob", "mob", id)
			case "food":
				for _, p := range players {
					p.SetFood(arg(1))
				}
				emit("food", "n", arg(1))
			case "hurt":
				for _, p := range players {
					p.Hurt(float64(arg(1)), entity.VoidDamageSource{})
				}
				emit("hurt", "n", arg(1))
			case "say":
				msg := strings.TrimSpace(strings.TrimPrefix(sc.Text(), "say"))
				for _, p := range players {
					p.Message("<Sheamus> " + msg)
				}
				emit("said", "msg", msg)
			case "night":
				w.SetTime(14000)
				emit("time", "t", 14000)
			case "day":
				w.SetTime(1000)
				emit("time", "t", 1000)
			case "inv":
				items := map[string]int{}
				for _, p := range players {
					for _, s := range p.Inventory().Items() {
						n, _ := s.Item().EncodeItem()
						items[n] += s.Count()
					}
				}
				emit("inv", "items", items)
			case "pos":
				for _, p := range players {
					v := p.Position()
					emit("pos", "x", v.X(), "y", v.Y(), "z", v.Z(), "health", p.Health(), "food", p.Food())
				}
			}
		})
	}
}

// logLevel is Warn, or Debug when BW_DEBUG is set (to see why a join failed).
func logLevel() slog.Level {
	if os.Getenv("BW_DEBUG") != "" {
		return slog.LevelDebug
	}
	return slog.LevelWarn
}

// rakNet is gophertunnel's RakNet network with a logger set (its own zero value has none and panics when used).
type rakNet struct{}

func (rakNet) DialContext(ctx context.Context, address string) (net.Conn, error) {
	return raknet.Dialer{ErrorLog: slog.Default()}.DialContext(ctx, address)
}

func (rakNet) PingContext(ctx context.Context, address string) ([]byte, error) {
	return raknet.Dialer{ErrorLog: slog.Default()}.PingContext(ctx, address)
}

func (rakNet) Listen(address string) (minecraft.NetworkListener, error) {
	return raknet.ListenConfig{ErrorLog: slog.Default()}.Listen(address)
}
