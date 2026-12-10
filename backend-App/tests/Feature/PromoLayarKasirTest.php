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
 * Skenario nyata dari kasir Cabang Roviga: "Promo buka outlet" (harga khusus,
 * otomatis) berjalan bersama "beli x" (beli 2 gratis 1, manual, maks 1x).
 */
class PromoLayarKasirTest extends TestCase
{
    use RefreshDatabase;

    public function test_keranjang_kasir_beli_2_gratis_1_berjalan(): void
    {
        $owner = User::create([
            'name' => 'Lukman', 'email' => 'lukman@example.test',
            'password' => bcrypt('secret'), 'role' => 'owner',
        ]);
        $store = Store::create(['name' => 'Cabang Roviga', 'owner_id' => $owner->id]);

        $komplit = MenuItem::withoutGlobalScope('store')->create([
            'store_id' => $store->id, 'name' => 'Bakso Komplit (Spesial/Tenis)',
            'price' => 25000, 'category' => 'Makanan', 'is_available' => true,
        ]);
        $iga = MenuItem::withoutGlobalScope('store')->create([
            'store_id' => $store->id, 'name' => 'Bakso Iga Komplit (Spesial/Tenis)',
            'price' => 35000, 'category' => 'Makanan', 'is_available' => true,
        ]);

        // Promo buka outlet: harga khusus, otomatis, kuota 100 porsi/hari.
        $buka = Promo::create([
            'owner_id' => $owner->id, 'name' => 'Promo buka outlet',
            'type' => Promo::TYPE_SPECIAL_PRICE, 'apply_mode' => Promo::MODE_AUTO,
            'start_date' => now()->subDay()->toDateString(),
            'end_date' => now()->addDay()->toDateString(),
            'daily_quota' => 100, 'quota_unit' => Promo::QUOTA_PORTION, 'is_active' => true,
        ]);
        $buka->stores()->attach($store->id);
        $buka->menuItems()->attach([
            $komplit->id => ['promo_price' => 20000],
            $iga->id => ['promo_price' => 30000],
        ]);

        // beli x: beli 2 gratis 1, manual, maks 1x/transaksi.
        $beliX = Promo::create([
            'owner_id' => $owner->id, 'name' => 'beli x',
            'type' => Promo::TYPE_BUY_GET, 'apply_mode' => Promo::MODE_MANUAL,
            'verification_note' => 'ig',
            'start_date' => now()->subDay()->toDateString(),
            'end_date' => now()->addDay()->toDateString(),
            'buy_qty' => 2, 'free_qty' => 1, 'max_per_order' => 1, 'is_active' => true,
        ]);
        $beliX->stores()->attach($store->id);
        $beliX->menuItems()->attach([$komplit->id => ['promo_price' => null], $iga->id => ['promo_price' => null]]);

        // Keranjang di layar: 1x Komplit + 2x Iga, kasir memakai "beli x".
        $lines = [
            ['menu_item_id' => $komplit->id, 'quantity' => 1, 'unit_price' => 25000.0],
            ['menu_item_id' => $iga->id, 'quantity' => 2, 'unit_price' => 35000.0],
        ];
        $result = app(PromoEngine::class)->evaluate($store->id, $lines, [$beliX->id], now());

        $total = 0.0;
        foreach ($result['lines'] as $splits) {
            foreach ($splits as $sp) {
                $total += $sp['price'] * $sp['quantity'];
            }
        }

        // Sebelum perbaikan: 80.000 dan "beli x" tidak jalan sama sekali.
        // Sekarang: Komplit (termurah, 20.000) digratiskan.
        // Bayar = 2 Iga x 30.000 = 60.000.
        $this->assertSame(60000.0, $total);

        // "beli x" benar-benar tercatat memakai 1 porsi.
        $buyGet = collect($result['applied'])->firstWhere('promo_id', $beliX->id);
        $this->assertNotNull($buyGet, 'Promo beli 2 gratis 1 harus berjalan');
        $this->assertSame(1, $buyGet['units']);

        // Tidak ada lagi peringatan menyesatkan "pesan minimal 3 porsi".
        $warnings = collect($result['messages'])->where('promo_id', $beliX->id)->pluck('text')->implode(' | ');
        $this->assertStringNotContainsString('minimal', $warnings);

        // Hemat total = harga normal 95.000 - bayar 60.000 = 35.000.
        $this->assertSame(35000.0, $result['discount']);

        // Kasir bisa memilih porsi lain yang digratiskan (Iga yang lebih mahal).
        $pilihIga = app(PromoEngine::class)->evaluate(
            $store->id, $lines, [$beliX->id], now(), null, false, false, null,
            [$beliX->id => [$iga->id]],
        );
        $totalIga = 0.0;
        foreach ($pilihIga['lines'] as $splits) {
            foreach ($splits as $sp) {
                $totalIga += $sp['price'] * $sp['quantity'];
            }
        }
        // Bayar = 1 Komplit 20.000 + 1 Iga 30.000 = 50.000.
        $this->assertSame(50000.0, $totalIga);
    }
}
