<?php

use Illuminate\Http\Request;
use Illuminate\Support\Facades\Route;
use App\Http\Controllers\Api\AuthController;
use App\Http\Controllers\Api\InventoryController;
use App\Http\Controllers\Api\InventoryReportController;
use App\Http\Controllers\Api\InventoryOverheadController;
use App\Http\Controllers\Api\MenuController;
use App\Http\Controllers\Api\MenuCategoryController;
use App\Http\Controllers\Api\KitchenCategoryController;
use App\Http\Controllers\Api\PositionQueueSettingController;
use App\Http\Controllers\Api\OrderController;
use App\Http\Controllers\Api\EmployeeController;
use App\Http\Controllers\Api\CapitalController;
use App\Http\Controllers\Api\RoleController;
use App\Http\Controllers\Api\StaffRoleController;
use App\Http\Controllers\Api\OutletController;
use App\Http\Controllers\Api\ProductStockController;
use App\Http\Controllers\Api\ServiceQueueController;
use App\Models\QueueService;
use App\Models\QueueTicket;
use App\Http\Controllers\Api\StoreController;
use App\Http\Controllers\Api\UserController;
use App\Http\Controllers\Api\TableController;
use App\Http\Controllers\Api\ParkingTicketController;
use App\Http\Controllers\QueueController;
use App\Http\Controllers\OrderHistoryController;
use App\Http\Controllers\DailyShoppingController;
use App\Http\Controllers\LeaveController;
use App\Http\Controllers\CashierShiftController;
use App\Http\Controllers\Api\MemberController;
use App\Http\Controllers\Api\PointRewardController;
use App\Http\Controllers\Api\AuditLogController;

// Public routes
Route::post('/login', [AuthController::class, 'login']);

// File lampiran chat: link bertanda tangan (bisa dipakai langsung di <img>)
Route::get('/chat-files/{message}', [\App\Http\Controllers\ChatController::class, 'file'])->name('chat.file');

// Protected routes
Route::middleware(['auth:sanctum'])->group(function () {
    // Auth routes
    Route::post('/logout', [AuthController::class, 'logout']);
    Route::get('/user', function (Request $request) {
        // Dipakai frontend untuk menyegarkan izin & outlet aktif tanpa login ulang.
        return $request->user()->load('storeRole:id,name');
    });

    // Jenis usaha (F&B, Retail, Apotek, Klinik, Jasa, Lainnya) + modul bawaannya
    Route::get('/business-types', [StoreController::class, 'businessTypes']);

    // Multi outlet milik owner: daftar, buka outlet baru, pindah outlet / Semua Outlet
    Route::get('/outlets', [OutletController::class, 'index']);
    Route::post('/outlets', [OutletController::class, 'store']);
    Route::post('/outlets/switch', [OutletController::class, 'switch']);
    Route::get('/outlets/{outlet}/menu-items', [OutletController::class, 'menuItems']);
    Route::post('/outlets/copy-menu', [OutletController::class, 'copyMenu']);

    // Role & akses karyawan buatan owner (berlaku di semua outlet owner)
    Route::get('/my-access', [StaffRoleController::class, 'mine']);
    Route::get('/staff-roles', [StaffRoleController::class, 'index']);
    Route::post('/staff-roles', [StaffRoleController::class, 'store']);
    Route::put('/staff-roles/{id}', [StaffRoleController::class, 'update']);
    Route::delete('/staff-roles/{id}', [StaffRoleController::class, 'destroy']);

    // Antrian layanan (klinik, apotek, jasa): nomor tiket, panggil, layar TV
    Route::get('/service-queue/services', [ServiceQueueController::class, 'services']);
    Route::post('/service-queue/services', [ServiceQueueController::class, 'storeService']);
    Route::put('/service-queue/services/{service}', [ServiceQueueController::class, 'updateService']);
    Route::delete('/service-queue/services/{service}', [ServiceQueueController::class, 'destroyService']);
    Route::post('/service-queue/services/{service}/call-next', [ServiceQueueController::class, 'callNext']);
    Route::get('/service-queue/tickets', [ServiceQueueController::class, 'tickets']);
    Route::post('/service-queue/tickets', [ServiceQueueController::class, 'take']);
    Route::post('/service-queue/tickets/{ticket}/{action}', [ServiceQueueController::class, 'action'])
        ->where('action', 'recall|serve|done|skip|requeue|cancel|transfer');
    Route::get('/service-queue/display', [ServiceQueueController::class, 'display']);

    // Pencatatan stok produk (retail / apotek): stok masuk/keluar/opname & kartu stok
    Route::post('/products/{menuItem}/stock', [ProductStockController::class, 'adjust']);
    Route::get('/products/{menuItem}/stock-movements', [ProductStockController::class, 'movements']);

    // Inventory routes (all authenticated users can view, only admin/owner can modify)
    Route::get('/inventory', [InventoryController::class, 'index']);
    Route::get('/inventory/{inventoryItem}', [InventoryController::class, 'show']);
    Route::get('/inventory/calculate/total-value', [InventoryController::class, 'calculateTotalValue']);
    Route::post('/inventory', [InventoryController::class, 'store']);
    Route::post('/inventory/bulk-update', [InventoryController::class, 'bulkUpdate']);
    Route::post('/inventory/import', [InventoryController::class, 'import']);
    Route::put('/inventory/{inventoryItem}', [InventoryController::class, 'update']);
    Route::delete('/inventory/{inventoryItem}', [InventoryController::class, 'destroy']);

    // Inventory Report routes
    Route::get('/inventory-reports/usage', [InventoryReportController::class, 'usageReport']);
    Route::get('/inventory-reports/daily-summary', [InventoryReportController::class, 'dailySummary']);
    Route::get('/inventory-reports/{inventoryItem}/history', [InventoryReportController::class, 'itemHistory']);
    Route::get('/inventory-reports/{inventoryItem}/daily-usage', [InventoryReportController::class, 'itemDailyUsage']);

    // Inventory Overhead routes
    Route::get('/inventory/overheads/monthly-recap', [InventoryOverheadController::class, 'monthlyRecap']);
    Route::get('/inventory/overheads', [InventoryOverheadController::class, 'index']);
    Route::post('/inventory/overheads', [InventoryOverheadController::class, 'store']);
    Route::put('/inventory/overheads/{overhead}', [InventoryOverheadController::class, 'update']);
    Route::delete('/inventory/overheads/{overhead}', [InventoryOverheadController::class, 'destroy']);

    // Menu routes (all authenticated users can view, only admin/owner can modify)
    // Kategori dapur (Bakso, Nasi Goreng, dst) — pengelompokan nota dapur & antrian
    Route::get('/kitchen-categories', [KitchenCategoryController::class, 'index']);
    Route::post('/kitchen-categories', [KitchenCategoryController::class, 'store']);
    Route::put('/kitchen-categories/{id}', [KitchenCategoryController::class, 'update']);
    Route::delete('/kitchen-categories/{id}', [KitchenCategoryController::class, 'destroy']);

    // Visibilitas antrian per jabatan karyawan (Koki hanya lihat kategorinya,
    // Pramusaji dibatasi ke pesanan sendiri, dst)
    Route::get('/position-queue-settings/my-scope', [PositionQueueSettingController::class, 'myScope']);
    Route::get('/position-queue-settings', [PositionQueueSettingController::class, 'index']);
    Route::post('/position-queue-settings', [PositionQueueSettingController::class, 'upsert']);
    Route::delete('/position-queue-settings/{id}', [PositionQueueSettingController::class, 'destroy']);

    // Urutan & gambar kategori menu dan foto menu (tampilan kasir)
    Route::get('/menu-categories', [MenuCategoryController::class, 'index']);
    Route::post('/menu-categories/reorder', [MenuCategoryController::class, 'reorder']);
    Route::put('/menu-categories/{id}', [MenuCategoryController::class, 'update']);
    Route::post('/menu-categories/{id}/image', [MenuCategoryController::class, 'uploadImage']);
    Route::delete('/menu-categories/{id}/image', [MenuCategoryController::class, 'deleteImage']);
    Route::post('/menu/reorder', [MenuCategoryController::class, 'reorderItems']);
    Route::post('/menu/{menuItem}/image', [MenuCategoryController::class, 'uploadItemImage']);
    Route::delete('/menu/{menuItem}/image', [MenuCategoryController::class, 'deleteItemImage']);

    Route::get('/menu', [MenuController::class, 'index']);
    Route::get('/menu/{menuItem}', [MenuController::class, 'show']);
    Route::post('/menu', [MenuController::class, 'store']);
    Route::put('/menu/{menuItem}', [MenuController::class, 'update']);
    Route::delete('/menu/{menuItem}', [MenuController::class, 'destroy']);

    // Order routes (all authenticated users can create, kasir sees own, admin/owner sees all)
    Route::get('/orders', [OrderController::class, 'index']);
    Route::post('/orders', [OrderController::class, 'store']);
    // Rekap pajak per nota (harian / mingguan / bulanan)
    Route::get('/reports/tax', [\App\Http\Controllers\Api\TaxReportController::class, 'index']);
    Route::get('/orders/{order}', [OrderController::class, 'show']);
    Route::get('/orders/{order}/edits', [OrderController::class, 'edits']);
    Route::get('/orders/{order}/wa-points-status', [OrderController::class, 'waPointsStatus']);
    Route::put('/orders/{order}', [OrderController::class, 'update']);
    Route::put('/orders/{order}/items', [OrderController::class, 'updateItems']);
    Route::post('/orders/{order}/items', [OrderController::class, 'addItems']);
    // Bayar tambahan terpisah (metode bayar bisa beda tiap batch)
    Route::post('/order-batches/{batch}/pay', [OrderController::class, 'payBatch']);

    // Tab Pembayaran: daftar pesanan hari ini + status bayarnya (ringan, khusus layar pelunasan)
    Route::get('/payment-tab/orders', [\App\Http\Controllers\Api\PaymentTabController::class, 'index']);
    Route::post('/orders/{order}/payment-proof', [OrderController::class, 'uploadPaymentProof']);
    Route::put('/orders/{order}/details', [OrderController::class, 'updateOrderDetails']);
    // Bayar per orang (per menu)
    Route::get('/orders/{order}/split-payments', [\App\Http\Controllers\Api\OrderSplitPaymentController::class, 'show']);
    Route::post('/orders/{order}/split-payments', [\App\Http\Controllers\Api\OrderSplitPaymentController::class, 'store']);
    Route::delete('/orders/{order}/split-payments/{payment}', [\App\Http\Controllers\Api\OrderSplitPaymentController::class, 'destroy']);
    // Parkir yang ikut ditagih di bon
    Route::post('/orders/{order}/parking', [\App\Http\Controllers\Api\OrderParkingController::class, 'store']);
    Route::delete('/orders/{order}/parking/{ticket}', [\App\Http\Controllers\Api\OrderParkingController::class, 'destroy']);
    Route::delete('/orders/{order}', [OrderController::class, 'destroy']);
    Route::get('/orders/report/sales', [OrderController::class, 'salesReport']);
    Route::get('/orders/report/hourly-heatmap', [OrderController::class, 'hourlyHeatmap']);

    // Table routes (all authenticated users can view, only admin/owner can modify)
    Route::get('/tables', [TableController::class, 'index']);
    Route::post('/tables', [TableController::class, 'store']);
    Route::get('/tables/{table}', [TableController::class, 'show']);
    Route::put('/tables/{table}', [TableController::class, 'update']);
    Route::delete('/tables/{table}', [TableController::class, 'destroy']);
    Route::post('/tables/{table}/assign', [TableController::class, 'assignOrder']);
    Route::post('/tables/{table}/release', [TableController::class, 'releaseTable']);
    Route::post('/tables/{table}/mark-served', [TableController::class, 'markServed']);

    // Parking ticket routes
    Route::get('/parking-tickets/statistics', [ParkingTicketController::class, 'statistics']);
    Route::get('/parking-tickets', [ParkingTicketController::class, 'index']);
    Route::post('/parking-tickets', [ParkingTicketController::class, 'store']);
    Route::post('/parking-tickets/{parkingTicket}/checkout', [ParkingTicketController::class, 'checkout']);

    // Queue routes
    Route::get('/queue', [QueueController::class, 'index']);
    Route::get('/queue/statistics', [QueueController::class, 'statistics']);
    // Fingerprint antrian: endpoint murah untuk polling. Frontend hanya memanggil
    // /queue + /queue/statistics saat nilai 'version' di sini berubah.
    Route::get('/queue/version', [QueueController::class, 'version']);
    // Status per batch tambahan (kartu antrian terpisah) — harus sebelum /queue/{id}/*
    Route::put('/queue/batch/{batchId}/status', [QueueController::class, 'updateBatchStatus']);
    Route::put('/queue/batch/{batchId}/drink-status', [QueueController::class, 'updateBatchDrinkStatus']);
    Route::put('/queue/{id}/status', [QueueController::class, 'updateStatus']);
    Route::put('/queue/{id}/drink-status', [QueueController::class, 'updateDrinkStatus']);
    Route::put('/queue/{id}/notes', [QueueController::class, 'updateNotes']);
    Route::post('/queue/{id}/revert', [QueueController::class, 'revertToQueue']);

    // Order History routes
    Route::get('/order-history', [OrderHistoryController::class, 'index']);
    Route::get('/order-history/statistics', [OrderHistoryController::class, 'statistics']);

    // Daily Shopping routes
    Route::get('/daily-shopping/users', [DailyShoppingController::class, 'getUsers']); // Must be before /{id} routes
    Route::get('/daily-shopping', [DailyShoppingController::class, 'index']);
    Route::post('/daily-shopping', [DailyShoppingController::class, 'store']);
    Route::put('/daily-shopping/{id}/status', [DailyShoppingController::class, 'updateStatus']);
    Route::delete('/daily-shopping/{id}', [DailyShoppingController::class, 'destroy']);
    Route::get('/daily-shopping/statistics', [DailyShoppingController::class, 'statistics']);
    Route::get('/daily-shopping/export', [DailyShoppingController::class, 'export']);
    Route::put('/daily-shopping/{id}', [DailyShoppingController::class, 'update']);
    Route::get('/daily-shopping/monthly-recap', [DailyShoppingController::class, 'monthlyRecap']);
    Route::get('/daily-shopping/range', [DailyShoppingController::class, 'rangeTotal']);

    // Employee routes
    Route::get('/employees', [EmployeeController::class, 'index']);
    Route::post('/employees', [EmployeeController::class, 'store']);
    Route::get('/employees/{user}', [EmployeeController::class, 'show']);
    Route::put('/employees/{user}', [EmployeeController::class, 'update']);
    Route::delete('/employees/{user}', [EmployeeController::class, 'destroy']);
    Route::get('/employees/{user}/salary', [EmployeeController::class, 'calculateSalary']);

    // Leave routes
    Route::get('/leaves', [LeaveController::class, 'index']);
    Route::post('/leaves', [LeaveController::class, 'store']);
    Route::post('/leaves/batch', [LeaveController::class, 'batchStore']);
    Route::put('/leaves/{id}', [LeaveController::class, 'update']);
    Route::delete('/leaves/{id}', [LeaveController::class, 'destroy']);
    Route::get('/leaves/export', [LeaveController::class, 'export']);

    // Cashier Shift routes
    Route::get('/cashier-shifts', [CashierShiftController::class, 'index']);
    Route::get('/cashier-shifts/active', [CashierShiftController::class, 'active']);
    Route::get('/cashier-shifts/summary', [CashierShiftController::class, 'summary']);
    Route::post('/cashier-shifts/open', [CashierShiftController::class, 'open']);
    Route::put('/cashier-shifts/{id}/close', [CashierShiftController::class, 'close']);
    Route::post('/cashier-shifts/{id}/expenses', [CashierShiftController::class, 'storeExpense']);
    Route::delete('/cashier-shifts/{id}/expenses/{expenseId}', [CashierShiftController::class, 'destroyExpense']);
    Route::put('/cashier-shifts-settings', [CashierShiftController::class, 'settings']);
    Route::post('/cashier-shifts/request-open', [CashierShiftController::class, 'requestOpen']);
    Route::post('/cashier-shifts/grant-open', [CashierShiftController::class, 'grantOpen']);
    // Chat internal toko
    Route::get('/chat/conversations', [\App\Http\Controllers\ChatController::class, 'conversations']);
    Route::get('/chat/contacts', [\App\Http\Controllers\ChatController::class, 'contacts']);
    Route::post('/chat/direct', [\App\Http\Controllers\ChatController::class, 'direct']);
    Route::get('/chat/conversations/{id}/messages', [\App\Http\Controllers\ChatController::class, 'messages']);
    Route::post('/chat/conversations/{id}/messages', [\App\Http\Controllers\ChatController::class, 'send'])->middleware('throttle:60,1');
    Route::post('/chat/conversations/{id}/read', [\App\Http\Controllers\ChatController::class, 'markRead']);
    Route::delete('/chat/messages/{id}', [\App\Http\Controllers\ChatController::class, 'destroyMessage']);
    Route::get('/chat/admin/users', [\App\Http\Controllers\ChatController::class, 'adminUsers']);
    Route::delete('/chat/admin/users/{userId}/messages', [\App\Http\Controllers\ChatController::class, 'adminPurgeUser']);
    Route::get('/push/config', [\App\Http\Controllers\PushSubscriptionController::class, 'config']);
    Route::post('/push/subscribe', [\App\Http\Controllers\PushSubscriptionController::class, 'subscribe'])->middleware('throttle:20,1');
    Route::post('/push/unsubscribe', [\App\Http\Controllers\PushSubscriptionController::class, 'unsubscribe']);
    Route::post('/push/test', [\App\Http\Controllers\PushSubscriptionController::class, 'test'])->middleware('throttle:5,1');
    // Promo: kelola (owner / izin Kelola Menu) + promo aktif & preview harga untuk kasir
    Route::get('/promos/active', [\App\Http\Controllers\Api\PromoController::class, 'active']);
    Route::post('/promos/preview', [\App\Http\Controllers\Api\PromoController::class, 'preview'])->middleware('throttle:240,1');
    Route::get('/promos/options', [\App\Http\Controllers\Api\PromoController::class, 'options']);
    Route::get('/promos', [\App\Http\Controllers\Api\PromoController::class, 'index']);
    Route::post('/promos', [\App\Http\Controllers\Api\PromoController::class, 'store']);
    Route::put('/promos/{promo}', [\App\Http\Controllers\Api\PromoController::class, 'update']);
    Route::delete('/promos/{promo}', [\App\Http\Controllers\Api\PromoController::class, 'destroy']);
    Route::get('/qz/certificate', [\App\Http\Controllers\Api\QzController::class, 'certificate']);
    Route::post('/qz/sign', [\App\Http\Controllers\Api\QzController::class, 'sign'])->middleware('throttle:120,1');
    Route::get('/notifications', [\App\Http\Controllers\AppNotificationController::class, 'index']);
    Route::post('/notifications/read-all', [\App\Http\Controllers\AppNotificationController::class, 'readAll']);
    Route::post('/notifications/{id}/read', [\App\Http\Controllers\AppNotificationController::class, 'read']);
    Route::get('/cashier-shifts/{id}', [CashierShiftController::class, 'show']);
    Route::put('/cashier-shifts/{id}', [CashierShiftController::class, 'update']);
    Route::delete('/cashier-shifts/{id}', [CashierShiftController::class, 'destroy']);

    // Member (CRM & Loyalty) routes
    Route::get('/members', [MemberController::class, 'index']);
    Route::post('/members', [MemberController::class, 'store']);
    Route::post('/members/find-by-phone', [MemberController::class, 'findByPhone']);
    Route::get('/members/rfm', [MemberController::class, 'rfm']);
    Route::get('/members/{member}', [MemberController::class, 'show']);
    Route::put('/members/{member}', [MemberController::class, 'update']);
    Route::delete('/members/{member}', [MemberController::class, 'destroy']);
    Route::get('/members/{member}/transactions', [MemberController::class, 'transactions']);
    Route::get('/members/{member}/order-history', [MemberController::class, 'orderHistory']);
    Route::get('/members/{member}/statistics', [MemberController::class, 'statistics']);
    Route::post('/members/{member}/send-points-info', [MemberController::class, 'sendPointsInfo']);
    Route::get('/members/{member}/wa-info-status', [MemberController::class, 'waInfoStatus']);

    // Point Rewards routes
    Route::get('/point-rewards', [PointRewardController::class, 'index']);
    Route::post('/point-rewards', [PointRewardController::class, 'store']);
    Route::put('/point-rewards/{pointReward}', [PointRewardController::class, 'update']);
    Route::delete('/point-rewards/{pointReward}', [PointRewardController::class, 'destroy']);

    // Audit Log routes (admin & owner — dicek di controller)
    Route::get('/audit-logs', [AuditLogController::class, 'index']);
    Route::get('/audit-logs/actions', [AuditLogController::class, 'actions']);

    // Capital routes
    Route::get('/capital', [CapitalController::class, 'index']);
    Route::post('/capital', [CapitalController::class, 'store']);
    Route::get('/capital/{capitalRecord}', [CapitalController::class, 'show']);
    Route::put('/capital/{capitalRecord}', [CapitalController::class, 'update']);
    Route::delete('/capital/{capitalRecord}', [CapitalController::class, 'destroy']);
    Route::get('/capital/calculate/breakeven', [CapitalController::class, 'calculateBreakeven']);

    // Store routes
    Route::get('/store', [StoreController::class, 'show']);
    Route::post('/store', [StoreController::class, 'store']);
    Route::put('/store', [StoreController::class, 'update']);
    Route::put('/store/modules', [StoreController::class, 'updateModules']);

    // Delivery routes
    Route::post('/delivery/calculate', [StoreController::class, 'calculateDeliveryFee']);


    // Roles & Permissions routes (Admin Only)
    Route::middleware(['role:admin'])->group(function () {
        Route::get('/roles', [RoleController::class, 'index']);
        Route::put('/roles/{role}', [RoleController::class, 'update']);
    });

    // System User Management (Admin Only)
    Route::middleware(['role:admin'])->group(function () {
        Route::apiResource('users', UserController::class);
        
        // Store Management (Admin Only)
        Route::get('/stores-management', [App\Http\Controllers\Api\StoreManagementController::class, 'index']);
        Route::get('/stores-management/{id}', [App\Http\Controllers\Api\StoreManagementController::class, 'show']);
        Route::put('/stores-management/{id}', [App\Http\Controllers\Api\StoreManagementController::class, 'update']);
        Route::delete('/stores-management/{id}', [App\Http\Controllers\Api\StoreManagementController::class, 'destroy']);
        Route::get('/stores-management/available/owners', [App\Http\Controllers\Api\StoreManagementController::class, 'availableOwners']);

        // Dashboard super admin: progres semua toko lintas jenis usaha
        Route::get('/admin/dashboard', [App\Http\Controllers\Api\AdminDashboardController::class, 'overview']);
        Route::get('/admin/dashboard/stores/{id}', [App\Http\Controllers\Api\AdminDashboardController::class, 'store']);
    });
});
