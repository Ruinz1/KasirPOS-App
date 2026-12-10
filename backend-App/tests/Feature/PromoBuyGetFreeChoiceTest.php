<?php

namespace Tests\Feature;

use App\Models\MenuItem;
use App\Models\Promo;
use App\Models\Store;
use App\Models\User;
use App\Services\PromoEngine;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

/**
 * Promo beli X gratis Y: porsi gratis dipilih kasir (atau porsi termurah bila
 * tidak dipilih), dan harga keranjang benar-benar terpotong.
 */
class PromoBuyGetFreeChoiceTest extends TestCase
{
    use RefreshDatabase;

    private Store $store;
    private MenuItem $kopi;   // 25.000 — mahal
    private MenuItem $teh;    // 10.000 — murah
    private Promo $promo;

    protected function setUp(): void
    {
        parent::setUp();

        $owner = User::create([
            'name' => 'Pemilik Uji',
            'email' => 'pemilik.uji@example.test',
            'password' => bcrypt('secret'),
            'role' => 'owner',
        ]);
        $this->store = Store::create(['name' => 'Outlet Uji', 'owner_id' => $owner->id]);
        $this->kopi = $this->menu('Kopi Susu', 25000);
        $this->teh = $this->menu('Teh Manis', 10000);

        $this->promo = Promo::create([
            'owner_id' => $owner->id,
            'name' => 'Beli 2 Gratis 1',
            'type' => Promo::TYPE_BUY_GET,
            'apply_mode' => Promo::MODE_AUTO,
            'start_date' => now()->subDay()->toDateString(),
            'end_date' => now()->addDay()->toDateString(),
            'buy_qty' => 2,
            'free_qty' => 1,
            'is_active' => true,
        ]);
        $this->promo->stores()->attach($this->store->id);
        $this->promo->menuItems()->attach([$this->kopi->id => ['promo_price' => null], $this->teh->id => ['promo_price' => null]]);
    }

    private function menu(string $name, float $price): MenuItem
    {
        return MenuItem::withoutGlobalScope('store')->create([
            'store_id' => $this->store->id,
            'name' => $name,
            'price' => $price,
            'category' => 'Minuman',
            'is_available' => true,
        ]);
    }

    /** @param array<int, array{0:MenuItem,1:int}> $cart */
    private function evaluate(array $cart, array $freeChoices = []): array
    {
        $lines = [];
        foreach ($cart as $i => [$menu, $qty]) {
            $lines[$i] = [
                'menu_item_id' => $menu->id,
                'quantity' => $qty,
                'unit_price' => (float) $menu->price,
            ];
        }

        return app(PromoEngine::class)->evaluate(
            $this->store->id,
            $lines,
            [],
            now(),
            null,
            false,
            false,
            null,
            $freeChoices,
        );
    }

    public function test_porsi_termurah_gratis_bila_kasir_tidak_memilih(): void
    {
        $result = $this->evaluate([[$this->kopi, 2], [$this->teh, 1]]);

        // Teh (10.000) yang gratis, bukan Kopi.
        $this->assertSame(10000.0, $result['discount']);
        $this->assertSame(0.0, collect($result['lines'][1])->firstWhere('promo_id', $this->promo->id)['price']);
    }

    public function test_kasir_memilih_porsi_mahal_yang_digratiskan(): void
    {
        $result = $this->evaluate([[$this->kopi, 2], [$this->teh, 1]], [$this->promo->id => [$this->kopi->id]]);

        // Kopi (25.000) yang gratis — pilihan kasir dihormati.
        $this->assertSame(25000.0, $result['discount']);
        $kopiSplits = collect($result['lines'][0]);
        $this->assertSame(0.0, $kopiSplits->firstWhere('promo_id', $this->promo->id)['price']);
        // Satu porsi Kopi gratis, satu tetap harga normal.
        $this->assertSame(1, $kopiSplits->firstWhere('promo_id', $this->promo->id)['quantity']);
        $this->assertSame(25000.0, $kopiSplits->firstWhere('promo_id', null)['price']);
        // Teh tidak kena promo.
        $this->assertNull(collect($result['lines'][1])->first()['promo_id']);
    }

    public function test_sisa_jatah_gratis_diisi_porsi_termurah(): void
    {
        // 4 Kopi + 2 Teh = 6 porsi -> 2 set -> 2 porsi gratis.
        // Kasir memilih 1 Kopi; sisa 1 jatah jatuh ke Teh (termurah).
        $result = $this->evaluate(
            [[$this->kopi, 4], [$this->teh, 2]],
            [$this->promo->id => [$this->kopi->id]],
        );

        $this->assertSame(35000.0, $result['discount']); // 25.000 + 10.000
    }

    public function test_pilihan_melebihi_jatah_dipotong_sesuai_jatah(): void
    {
        // Hanya 1 porsi gratis tersedia, kasir memilih 3.
        $result = $this->evaluate(
            [[$this->kopi, 2], [$this->teh, 1]],
            [$this->promo->id => [$this->kopi->id, $this->kopi->id, $this->kopi->id]],
        );

        $this->assertSame(25000.0, $result['discount']);
        $this->assertSame(1, collect($result['applied'])->firstWhere('promo_id', $this->promo->id)['units']);
    }

    public function test_memilih_menu_di_luar_keranjang_kembali_ke_bawaan(): void
    {
        $result = $this->evaluate([[$this->kopi, 2], [$this->teh, 1]], [$this->promo->id => [99999]]);

        $this->assertSame(10000.0, $result['discount']);
    }

    public function test_kuota_harian_membatasi_porsi_gratis(): void
    {
        $this->promo->update(['daily_quota' => 1, 'quota_unit' => Promo::QUOTA_PORTION]);

        // 6 porsi (2 set) tapi kuota hanya 1 porsi gratis.
        $result = $this->evaluate(
            [[$this->kopi, 4], [$this->teh, 2]],
            [$this->promo->id => [$this->kopi->id, $this->kopi->id]],
        );

        $this->assertSame(25000.0, $result['discount']);
    }

    public function test_pilihan_ditawarkan_hanya_bila_menu_promo_lebih_dari_satu(): void
    {
        // Dua menu promo di keranjang -> kasir boleh memilih.
        $result = $this->evaluate([[$this->kopi, 2], [$this->teh, 1]]);
        $this->assertCount(1, $result['choices']);
        $choice = $result['choices'][0];
        $this->assertSame(1, $choice['free_slots']);
        $this->assertSame(2, $choice['buy_qty']);
        $this->assertSame(1, $choice['free_qty']);
        $this->assertEqualsCanonicalizing(
            [$this->kopi->id, $this->teh->id],
            array_column($choice['options'], 'menu_item_id'),
        );
        // Porsi yang sedang digratiskan server ditandai.
        $teh = collect($choice['options'])->firstWhere('menu_item_id', $this->teh->id);
        $this->assertSame(1, $teh['chosen']);

        // Satu jenis menu saja -> tidak ada yang perlu dipilih.
        $single = $this->evaluate([[$this->kopi, 3]]);
        $this->assertSame([], $single['choices']);
    }

    public function test_total_keranjang_terpotong_sesuai_pilihan(): void
    {
        $cart = [[$this->kopi, 2], [$this->teh, 1]];
        $normal = 2 * 25000 + 10000; // 60.000

        $auto = $this->evaluate($cart);
        $this->assertSame((float) ($normal - 10000), $this->cartTotal($auto));

        $chosen = $this->evaluate($cart, [$this->promo->id => [$this->kopi->id]]);
        $this->assertSame((float) ($normal - 25000), $this->cartTotal($chosen));
    }

    private function cartTotal(array $result): float
    {
        $total = 0.0;
        foreach ($result['lines'] as $splits) {
            foreach ($splits as $split) {
                $total += $split['price'] * $split['quantity'];
            }
        }
        return $total;
    }

    // ── Gabungan harga khusus + beli X gratis Y ──────────────────────────
    // Kasus nyata dari kasir: "Promo buka outlet" sudah menurunkan harga semua
    // porsi, lalu kasir memakai "beli 2 gratis 1".

    private function specialPricePromo(float $kopi, float $teh): Promo
    {
        $special = Promo::create([
            'owner_id' => $this->promo->owner_id,
            'name' => 'Promo buka outlet',
            'type' => Promo::TYPE_SPECIAL_PRICE,
            'apply_mode' => Promo::MODE_AUTO,
            'start_date' => now()->subDay()->toDateString(),
            'end_date' => now()->addDay()->toDateString(),
            'is_active' => true,
        ]);
        $special->stores()->attach($this->store->id);
        $special->menuItems()->attach([
            $this->kopi->id => ['promo_price' => $kopi],
            $this->teh->id => ['promo_price' => $teh],
        ]);

        return $special;
    }

    public function test_beli_gratis_tetap_jalan_walau_porsi_sudah_dapat_harga_khusus(): void
    {
        // Kopi 25.000 -> 20.000, Teh 10.000 -> 8.000.
        $special = $this->specialPricePromo(20000, 8000);

        // 2 Kopi + 1 Teh = 3 porsi -> syarat beli 2 gratis 1 terpenuhi.
        $result = $this->evaluate([[$this->kopi, 2], [$this->teh, 1]]);

        // Harga khusus: 2x20.000 + 1x8.000 = 48.000.
        // Teh (termurah, 8.000) digratiskan -> bayar 40.000.
        $this->assertSame(40000.0, $this->cartTotal($result));

        // Hemat total = 25.000+25.000+10.000 (95.000? tidak) — hitung dari normal:
        // normal = 2x25.000 + 1x10.000 = 60.000; bayar 40.000 -> hemat 20.000.
        $this->assertSame(20000.0, $result['discount']);

        // Porsi gratis tidak dihitung hemat dua kali: harga khusus hanya mencatat
        // 2 porsi Kopi (yang benar-benar dibayar harga promo).
        $specialApplied = collect($result['applied'])->firstWhere('promo_id', $special->id);
        $this->assertSame(2, $specialApplied['units']);
        $this->assertSame(10000.0, $specialApplied['discount']); // 2 x (25.000-20.000)

        // Beli-gratis mencatat 1 porsi Teh, potongan sebesar harga normalnya.
        $buyGet = collect($result['applied'])->firstWhere('promo_id', $this->promo->id);
        $this->assertSame(1, $buyGet['units']);
        $this->assertSame(10000.0, $buyGet['discount']);

        // Jumlah potongan tiap promo = total hemat.
        $this->assertSame($result['discount'], $specialApplied['discount'] + $buyGet['discount']);
    }

    public function test_menggratiskan_porsi_berharga_khusus_tidak_hitung_hemat_dua_kali(): void
    {
        // Kopi 25.000 -> 20.000; kasir minta Kopi yang digratiskan.
        $special = $this->specialPricePromo(20000, 8000);

        $result = $this->evaluate(
            [[$this->kopi, 2], [$this->teh, 1]],
            [$this->promo->id => [$this->kopi->id]],
        );

        // Bayar: 1 Kopi 20.000 + 1 Teh 8.000 = 28.000 (1 Kopi gratis).
        $this->assertSame(28000.0, $this->cartTotal($result));
        // Normal 60.000 -> hemat 32.000.
        $this->assertSame(32000.0, $result['discount']);

        // Harga khusus kini hanya untuk 1 Kopi + 1 Teh yang dibayar.
        $specialApplied = collect($result['applied'])->firstWhere('promo_id', $special->id);
        $this->assertSame(2, $specialApplied['units']);
        $this->assertSame(7000.0, $specialApplied['discount']); // 5.000 + 2.000

        // Porsi Kopi yang gratis batal dibayar seluruhnya: potongan 25.000.
        $buyGet = collect($result['applied'])->firstWhere('promo_id', $this->promo->id);
        $this->assertSame(1, $buyGet['units']);
        $this->assertSame(25000.0, $buyGet['discount']);

        $this->assertSame($result['discount'], $specialApplied['discount'] + $buyGet['discount']);
    }

    public function test_kuota_harga_khusus_dikembalikan_saat_porsinya_digratiskan(): void
    {
        $special = $this->specialPricePromo(20000, 8000);
        $special->update(['daily_quota' => 2, 'quota_unit' => Promo::QUOTA_PORTION]);

        // 2 Kopi + 1 Teh: kuota harga khusus 2 porsi (Kopi saja), Teh harga normal.
        $result = $this->evaluate([[$this->kopi, 2], [$this->teh, 1]]);

        // Teh (10.000 normal, termurah) digratiskan.
        // Bayar 2 Kopi x 20.000 = 40.000.
        $this->assertSame(40000.0, $this->cartTotal($result));

        // Kuota harga khusus tetap terpakai 2 porsi Kopi.
        $quota = collect($result['quota'])->firstWhere('promo_id', $special->id);
        $this->assertSame(0, $quota['remaining']);
    }

    public function test_total_item_di_nota_tetap_utuh_saat_promo_digabung(): void
    {
        $this->specialPricePromo(20000, 8000);
        $result = $this->evaluate([[$this->kopi, 2], [$this->teh, 1]]);

        // Jumlah porsi tiap baris harus tetap sama dengan yang dipesan.
        $this->assertSame(2, collect($result['lines'][0])->sum('quantity'));
        $this->assertSame(1, collect($result['lines'][1])->sum('quantity'));

        // Tidak ada baris dengan porsi 0 yang tersisa.
        foreach ($result['lines'] as $splits) {
            foreach ($splits as $split) {
                $this->assertGreaterThan(0, $split['quantity']);
            }
        }
    }

    public function test_harga_di_pemilih_adalah_harga_normal_bukan_harga_khusus(): void
    {
        // Kopi 25.000 -> 20.000 oleh harga khusus.
        $this->specialPricePromo(20000, 8000);

        $result = $this->evaluate([[$this->kopi, 2], [$this->teh, 1]]);
        $choice = $result['choices'][0];

        // Pemilih menampilkan harga NORMAL, karena itulah yang batal dibayar
        // kalau porsi tsb digratiskan — jadi angka di pemilih cocok dengan
        // "Hemat promo" di layar kasir.
        $kopi = collect($choice['options'])->firstWhere('menu_item_id', $this->kopi->id);
        $teh = collect($choice['options'])->firstWhere('menu_item_id', $this->teh->id);
        $this->assertSame(25000.0, $kopi['price']);
        $this->assertSame(10000.0, $teh['price']);

        // Angka yang dihitung layar dari pemilih = potongan beli-gratis asli.
        $buyGet = collect($result['applied'])->firstWhere('promo_id', $this->promo->id);
        $dariPemilih = collect($choice['options'])->sum(fn ($o) => $o['price'] * $o['chosen']);
        $this->assertSame($buyGet['discount'], (float) $dariPemilih);
    }

    public function test_pemilih_cocok_dengan_potongan_saat_porsi_mahal_dipilih(): void
    {
        $this->specialPricePromo(20000, 8000);

        $result = $this->evaluate(
            [[$this->kopi, 2], [$this->teh, 1]],
            [$this->promo->id => [$this->kopi->id]],
        );

        $choice = $result['choices'][0];
        $buyGet = collect($result['applied'])->firstWhere('promo_id', $this->promo->id);
        $dariPemilih = collect($choice['options'])->sum(fn ($o) => $o['price'] * $o['chosen']);

        $this->assertSame(25000.0, (float) $dariPemilih);
        $this->assertSame($buyGet['discount'], (float) $dariPemilih);
    }
}
