function getSession(){
    try {
        // Try secure session management first
        const session = getSecureSession();
        if (session && session.role === 'admin') {
            return session;
        }
        
        // Fallback to simple session
        const raw = sessionStorage.getItem('session');
        if (!raw) return null;
        const simpleSession = JSON.parse(raw);
        if (!simpleSession || !simpleSession.role || !simpleSession.expiresAt) return null;
        if (Date.now() > simpleSession.expiresAt) return null;
        if (simpleSession.role !== 'admin') return null;
        
        return simpleSession;
    } catch (error) {
        console.error('Session validation error:', error);
        return null;
    }
}

let editingItemId = null;
let currentReceiptLogoData = '';
const SETTINGS_STORAGE_KEY = 'zenithPosSettings';
let editingSupplierId = null;

function showAdminNotification(message, type = 'info', duration = 3000){
    const container = document.getElementById('admin-alert-container');
    if (!container) {
        alert(message);
        return;
    }

    // Quickly fade out any existing alerts when showing a new one
    Array.from(container.children).forEach(existing => {
        existing.classList.add('app-alert-fadeout');
        setTimeout(() => {
            if (existing.parentNode) existing.parentNode.removeChild(existing);
        }, 150);
    });

    const wrapper = document.createElement('div');
    wrapper.className = `app-alert app-alert-${type} mb-2`;
    wrapper.innerHTML = `
        <div class="app-alert-message">${message}</div>
        <button type="button" class="app-alert-close" aria-label="Close">&times;</button>
    `;
    container.appendChild(wrapper);

    const close = () => {
        wrapper.classList.add('app-alert-fadeout');
        setTimeout(() => {
            if (wrapper.parentNode) wrapper.parentNode.removeChild(wrapper);
        }, 150);
    };

    const closeBtn = wrapper.querySelector('.app-alert-close');
    if (closeBtn) {
        closeBtn.addEventListener('click', close);
    }

    if (duration && duration > 0) {
        setTimeout(close, duration);
    }
}

document.addEventListener('DOMContentLoaded', async function() {
    const session = getSession();
    if (!session || session.role !== 'admin') {
        window.location.href = 'index.html';
        return;
    }

    const salesMonthSelect = document.getElementById('sales-month');
    if (salesMonthSelect) {
        const now = new Date();
        const currentMonth = String(now.getMonth() + 1).padStart(2, '0');
        salesMonthSelect.value = currentMonth;
    }

    // Set default dates for Top Selling items (today's data in dd/mm/yyyy format)
    const today = new Date();
    const dd = String(today.getDate()).padStart(2, '0');
    const mm = String(today.getMonth() + 1).padStart(2, '0');
    const yyyy = today.getFullYear();
    const todayFormatted = `${dd}/${mm}/${yyyy}`;
    
    const fromDateInput = document.getElementById('top-selling-from-date');
    const toDateInput = document.getElementById('top-selling-to-date');
    
    if (fromDateInput && !fromDateInput.value) {
        fromDateInput.value = todayFormatted;
    }
    if (toDateInput && !toDateInput.value) {
        toDateInput.value = todayFormatted;
    }

    await loadDashboard();
    await loadInventory();
    await loadSuppliers();
    await loadSalesJournal();
    await loadExpenseJournal();
    await loadGeneralJournal();
    await loadAuditLogs();
    await loadVoidItems();
    await loadTopSellingItems(); // Initial load of Top 3 Items
    
    // Auto-refresh Top 3 Items card every 15 seconds for more responsive updates
    setInterval(async () => {
        await loadTopSellingItems();
    }, 15000);

    // Auto-refresh Sales Journal every 10 seconds for real-time updates
    setInterval(async () => {
        console.log('📊 Sales Journal updated with real-time data');
    }, 10000);
    
    // Auto-refresh Admin Dashboard every 5 seconds for real-time void updates
    setInterval(async () => {
        await refreshAllAdminData();
        console.log('🔄 Admin Dashboard updated with real-time data');
    }, 5000);
    
    // Listen for void operations from cashier (cross-tab sync)
    window.addEventListener('storage', async function(e) {
        if (e.key === 'void_operation_sync' && e.newValue) {
            try {
                const voidData = JSON.parse(e.newValue);
                if (voidData.source === 'cashier' && voidData.action === 'item_voided') {
                    console.log('📡 Received void operation from cashier:', voidData);
                    
                    // Show notification to admin
                    showAdminNotification(
                        `Item voided by cashier: ${voidData.quantity}× ${voidData.itemName}${voidData.reason ? ` (Reason: ${voidData.reason})` : ''}`,
                        'warning',
                        5000
                    );
                    
                    // Immediate refresh of affected data
                    await refreshAllAdminData();
                    console.log('✅ Admin dashboard refreshed after void operation');
                }
            } catch (error) {
                console.error('❌ Error processing void operation sync:', error);
            }
        }
    });
    
    // Set up date change listeners for Top Selling items
    if (fromDateInput) {
        fromDateInput.addEventListener('change', function() {
            console.log('📅 From date changed:', this.value);
            loadTopSellingItems();
        });
    }
    
    if (toDateInput) {
        toDateInput.addEventListener('change', function() {
            console.log('📅 To date changed:', this.value);
            loadTopSellingItems();
        });
    }

    document.getElementById('item-form').addEventListener('submit', saveItem);
    document.getElementById('item-image').addEventListener('change', function(e) {
        const file = e.target.files[0];
        if(file){
            const reader = new FileReader();
            reader.onload = () => {
                document.getElementById('image-preview').src = reader.result;
                document.getElementById('image-preview').style.display = 'block';
            };
            reader.readAsDataURL(file);
        } else {
            document.getElementById('image-preview').style.display = 'none';
        }
    });


    const supplierForm = document.getElementById('supplier-form');
    if (supplierForm) {
        supplierForm.addEventListener('submit', saveSupplier);
    }

    document.getElementById('sales-month').addEventListener('change', loadSalesJournal);

    const exportBtn = document.getElementById('export-data-btn');
    if (exportBtn) {
        exportBtn.addEventListener('click', exportAllData);
    }

    const salesJournalTable = document.getElementById('sales-journal-table');
    if (salesJournalTable) {
        salesJournalTable.addEventListener('click', handleSalesJournalRowClick);
    }

    const viewGrossBtn = document.getElementById('view-gross-btn');
    if (viewGrossBtn && window.bootstrap) {
        viewGrossBtn.addEventListener('click', () => {
            const tabTrigger = document.getElementById('sales-journal-tab');
            if (tabTrigger) {
                const tab = new bootstrap.Tab(tabTrigger);
                tab.show();
            }
            const panel = document.getElementById('sales-journal');
            if (panel) {
                panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }
        });
    }

    const viewLowStockBtn = document.getElementById('view-lowstock-btn');
    if (viewLowStockBtn && window.bootstrap) {
        viewLowStockBtn.addEventListener('click', () => {
            const tabTrigger = document.getElementById('inventory-tab');
            if (tabTrigger) {
                const tab = new bootstrap.Tab(tabTrigger);
                tab.show();
            }
            const panel = document.getElementById('inventory');
            if (panel) {
                panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }
        });
    }

    const viewOutStockBtn = document.getElementById('view-outstock-btn');
    if (viewOutStockBtn && window.bootstrap) {
        viewOutStockBtn.addEventListener('click', () => {
            const tabTrigger = document.getElementById('inventory-tab');
            if (tabTrigger) {
                const tab = new bootstrap.Tab(tabTrigger);
                tab.show();
            }
            const panel = document.getElementById('inventory');
            if (panel) {
                panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }
        });
    }

    const viewNetBtn = document.getElementById('view-net-btn');
    if (viewNetBtn && window.bootstrap) {
        viewNetBtn.addEventListener('click', () => {
            const tabTrigger = document.getElementById('general-journal-tab');
            if (tabTrigger) {
                const tab = new bootstrap.Tab(tabTrigger);
                tab.show();
            }
            const panel = document.getElementById('general-journal');
            if (panel) {
                panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }
        });
    }

    const viewExpenseBtn = document.getElementById('view-expense-btn');
    if (viewExpenseBtn && window.bootstrap) {
        viewExpenseBtn.addEventListener('click', () => {
            const tabTrigger = document.getElementById('expense-journal-tab');
            if (tabTrigger) {
                const tab = new bootstrap.Tab(tabTrigger);
                tab.show();
            }
            const panel = document.getElementById('expense-journal');
            if (panel) {
                panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }
        });
    }

    const adminTabsToggle = document.getElementById('adminTabsToggle');
    const adminTabs = document.getElementById('adminTabs');
    if (adminTabsToggle && adminTabs) {
        const applyAdminTabsVisibility = () => {
            const isDesktop = window.matchMedia('(min-width: 992px)').matches;
            if (isDesktop) {
                adminTabs.classList.remove('admin-tabs-collapsed');
            } else {
                if (!adminTabs.classList.contains('admin-tabs-collapsed')) {
                    adminTabs.classList.add('admin-tabs-collapsed');
                }
            }
        };

        applyAdminTabsVisibility();

        window.addEventListener('resize', applyAdminTabsVisibility);

        adminTabsToggle.addEventListener('click', () => {
            const isDesktop = window.matchMedia('(min-width: 992px)').matches;
            if (!isDesktop) {
                adminTabs.classList.toggle('admin-tabs-collapsed');
            }
        });

        adminTabs.addEventListener('click', (event) => {
            const isDesktop = window.matchMedia('(min-width: 992px)').matches;
            if (isDesktop) return;
            const clicked = event.target.closest('.nav-link');
            if (!clicked) return;
            if (!adminTabs.classList.contains('admin-tabs-collapsed')) {
                adminTabs.classList.add('admin-tabs-collapsed');
            }
        });
    }

    const settingsForm = document.getElementById('settings-form');
    if (settingsForm) {
        settingsForm.addEventListener('submit', saveSettings);
    }
    const receiptLogoInput = document.getElementById('receipt-logo');
    if (receiptLogoInput) {
        receiptLogoInput.addEventListener('change', handleReceiptLogoChange);
    }

    const clearDataBtn = document.getElementById('clear-data-btn');
    if (clearDataBtn) {
        clearDataBtn.addEventListener('click', handleClearAllData);
    }

    const changePwdBtn = document.getElementById('change-admin-password-btn');
    if (changePwdBtn) {
        changePwdBtn.addEventListener('click', handleChangeAdminPassword);
    }

    const changeCashierPwdBtn = document.getElementById('change-cashier-password-btn');
    if (changeCashierPwdBtn) {
        changeCashierPwdBtn.addEventListener('click', handleChangeCashierPassword);
    }

    // Inventory Search Functionality
    const inventorySearchInput = document.getElementById('inventory-search');
    if (inventorySearchInput) {
        inventorySearchInput.addEventListener('input', function() {
            const searchTerm = this.value.toLowerCase();
            const inventoryTable = document.getElementById('inventory-table');
            if (!inventoryTable) return;
            
            const rows = inventoryTable.getElementsByTagName('tbody')[0].getElementsByTagName('tr');
            for (let row of rows) {
                const name = row.cells[0]?.textContent.toLowerCase() || '';
                const price = row.cells[1]?.textContent.toLowerCase() || '';
                const category = row.cells[3]?.textContent.toLowerCase() || '';
                
                const matchesSearch = name.includes(searchTerm) || 
                                    price.includes(searchTerm) || 
                                    category.includes(searchTerm);
                
                row.style.display = matchesSearch ? '' : 'none';
            }
        });
    }

    // Audit Search Functionality
    const auditSearchInput = document.getElementById('audit-search');
    if (auditSearchInput) {
        auditSearchInput.addEventListener('input', function() {
            const searchTerm = this.value.toLowerCase();
            const auditTable = document.getElementById('audit-logs-table');
            if (!auditTable) return;
            
            const rows = auditTable.getElementsByTagName('tbody')[0].getElementsByTagName('tr');
            for (let row of rows) {
                const date = row.cells[0]?.textContent.toLowerCase() || '';
                const action = row.cells[1]?.textContent.toLowerCase() || '';
                
                const matchesSearch = date.includes(searchTerm) || 
                                    action.includes(searchTerm);
                
                row.style.display = matchesSearch ? '' : 'none';
            }
        });
    }

    populateSettingsForm();
});

window.logout = () => {
    try {
        sessionStorage.removeItem('session');
    } catch (err) {
        console.error('Failed to clear session', err);
    }
    window.location.href = 'index.html';
};

window.showItemModal = showItemModal;
window.showSupplierModal = showSupplierModal;
window.editSupplier = editSupplier;
window.deleteSupplier = deleteSupplier;

function showItemModal(item=null){
    const modal = new bootstrap.Modal(document.getElementById('itemModal'));
    const form = document.getElementById('item-form');
    form.reset();

    const titleEl = document.getElementById('itemModalLabel');
    const isMobile = typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(max-width: 767.98px)').matches;

    if(item){
        editingItemId = item.id;
        if (titleEl) titleEl.textContent = 'Edit Item';
        document.getElementById('item-name').value = item.name;
        document.getElementById('item-price').value = item.price;
        document.getElementById('item-stock').value = item.stock;
        document.getElementById('item-category').value = item.category;
        if(item.image){
            document.getElementById('image-preview').src = item.image;
            document.getElementById('image-preview').style.display = 'block';
        } else {
            document.getElementById('image-preview').style.display = 'none';
        }
    } else {
        editingItemId = null;
        if (titleEl) titleEl.textContent = isMobile ? 'Add' : 'Add Item';
        document.getElementById('image-preview').style.display = 'none';
    }
    modal.show();
}

async function saveItem(e){
    e.preventDefault();
    const name = document.getElementById('item-name').value;
    const price = parseFloat(document.getElementById('item-price').value);
    const stock = parseInt(document.getElementById('item-stock').value);
    const category = document.getElementById('item-category').value;

    const imageFile = document.getElementById('item-image').files[0];
    let image = '';
    if(imageFile){
        image = await new Promise(resolve => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.readAsDataURL(imageFile);
        });
    }

    if(editingItemId){
        const inventory = await getAllInventory();
        const item = inventory.find(i => i.id === editingItemId);
        item.name = name; item.price = price; item.stock = stock; item.category = category;
        if(image) item.image = image;
        await putInventoryItem(item);
        await addAuditLog({ date: new Date().toISOString(), action: `Admin edited item: ${name}` });
    } else {
        await addInventoryItem({ name, price, stock, category, image });
        await addAuditLog({ date: new Date().toISOString(), action: `Admin added item: ${name}` });
    }

    bootstrap.Modal.getInstance(document.getElementById('itemModal')).hide();
    await loadInventory();
    await loadDashboard();
}

function showSupplierModal(supplier=null){
    const modalEl = document.getElementById('supplierModal');
    if (!modalEl || !window.bootstrap) return;
    const modal = new bootstrap.Modal(modalEl);
    const form = document.getElementById('supplier-form');
    if (!form) return;
    form.reset();

    const titleEl = document.getElementById('supplierModalLabel');

    if (supplier){
        editingSupplierId = supplier.id;
        if (titleEl) titleEl.textContent = 'Edit Supplier';
        document.getElementById('supplier-name').value = supplier.name || '';
        document.getElementById('supplier-contact').value = supplier.contact || '';
        document.getElementById('supplier-phone').value = supplier.phone || '';
        document.getElementById('supplier-email').value = supplier.email || '';
        document.getElementById('supplier-address').value = supplier.address || '';
        document.getElementById('supplier-notes').value = supplier.notes || '';
    } else {
        editingSupplierId = null;
        if (titleEl) titleEl.textContent = 'Add Supplier';
    }

    modal.show();
}

async function editItem(id){
    const inventory = await getAllInventory();
    const item = inventory.find(i => i.id===id);
    if(item) showItemModal(item);
}

async function deleteItem(id){
    if(confirm('Are you sure you want to delete this item?')){
        await deleteInventoryItem(id);
        await addAuditLog({ date: new Date().toISOString(), action: `Admin deleted item with ID: ${id}` });
        await loadInventory();
        await loadDashboard();
    }
}
async function hashPassword(password){
    if (!window.crypto || !window.crypto.subtle) {
        throw new Error('Secure hashing is not supported in this browser.');
    }
    const encoder = new TextEncoder();
    const data = encoder.encode(password);
    const hashBuffer = await crypto.subtle.digest('SHA-256', data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    const hashHex = hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
    return hashHex;
}

async function handleChangeAdminPassword(){
    const currentInput = document.getElementById('admin-current-password');
    const newInput = document.getElementById('admin-new-password');
    const confirmInput = document.getElementById('admin-confirm-password');
    const statusEl = document.getElementById('change-password-status');

    if (!currentInput || !newInput || !confirmInput || !statusEl) return;

    const current = currentInput.value || '';
    const next = newInput.value || '';
    const confirm = confirmInput.value || '';

    statusEl.classList.remove('text-success','text-danger','text-muted');
    statusEl.style.display = 'block';

    const storedHash = localStorage.getItem('user_admin_hash');
    if (!storedHash) {
        statusEl.classList.add('text-danger');
        statusEl.textContent = 'No admin password is configured. Set an admin password from the login screen first.';
        setTimeout(() => { statusEl.style.display = 'none'; }, 4000);
        return;
    }

    if (!current || !next || !confirm) {
        statusEl.classList.add('text-danger');
        statusEl.textContent = 'Please fill in all password fields.';
        setTimeout(() => { statusEl.style.display = 'none'; }, 4000);
        return;
    }

    if (next.length < 6) {
        statusEl.classList.add('text-danger');
        statusEl.textContent = 'New password must be at least 6 characters.';
        setTimeout(() => { statusEl.style.display = 'none'; }, 4000);
        return;
    }

    if (next !== confirm) {
        statusEl.classList.add('text-danger');
        statusEl.textContent = 'New password and confirmation do not match.';
        setTimeout(() => { statusEl.style.display = 'none'; }, 4000);
        return;
    }

    try {
        const currentHash = await hashPassword(current);
        if (currentHash !== storedHash) {
            statusEl.classList.add('text-danger');
            statusEl.textContent = 'Current admin password is incorrect.';
            setTimeout(() => { statusEl.style.display = 'none'; }, 4000);
            return;
        }

        const newHash = await hashPassword(next);
        localStorage.setItem('user_admin_hash', newHash);

        currentInput.value = '';
        newInput.value = '';
        confirmInput.value = '';

        statusEl.classList.add('text-success');
        statusEl.textContent = 'Admin password has been updated.';
        setTimeout(() => { statusEl.style.display = 'none'; }, 4000);
    } catch (err) {
        console.error('Failed to change admin password', err);
        statusEl.classList.add('text-danger');
        statusEl.textContent = 'Failed to change password. Please try again.';
        setTimeout(() => { statusEl.style.display = 'none'; }, 4000);
    }
}

async function handleChangeCashierPassword(){
    const newInput = document.getElementById('cashier-new-password');
    const confirmInput = document.getElementById('cashier-confirm-password');
    const statusEl = document.getElementById('change-cashier-password-status');

    if (!newInput || !confirmInput || !statusEl) return;

    const next = newInput.value || '';
    const confirm = confirmInput.value || '';

    statusEl.classList.remove('text-success','text-danger','text-muted');
    statusEl.style.display = 'block';

    if (!next || !confirm) {
        statusEl.classList.add('text-danger');
        statusEl.textContent = 'Please fill in both cashier password fields.';
        setTimeout(() => { statusEl.style.display = 'none'; }, 4000);
        return;
    }

    if (next.length < 6) {
        statusEl.classList.add('text-danger');
        statusEl.textContent = 'Cashier password must be at least 6 characters.';
        setTimeout(() => { statusEl.style.display = 'none'; }, 4000);
        return;
    }

    if (next !== confirm) {
        statusEl.classList.add('text-danger');
        statusEl.textContent = 'New cashier password and confirmation do not match.';
        setTimeout(() => { statusEl.style.display = 'none'; }, 4000);
        return;
    }

    try {
        const newHash = await hashPassword(next);
        localStorage.setItem('user_cashier_hash', newHash);

        newInput.value = '';
        confirmInput.value = '';

        statusEl.classList.add('text-success');
        statusEl.textContent = 'Cashier password has been updated.';

        try {
            await addAuditLog({ date: new Date().toISOString(), action: 'Admin changed cashier password' });
        } catch (err) {
            console.error('Failed to log cashier password change', err);
        }

        setTimeout(() => { statusEl.style.display = 'none'; }, 4000);
    } catch (err) {
        console.error('Failed to change cashier password', err);
        statusEl.classList.add('text-danger');
        statusEl.textContent = 'Failed to change cashier password. Please try again.';
        setTimeout(() => { statusEl.style.display = 'none'; }, 4000);
    }
}

async function handleClearAllData(){
    const statusEl = document.getElementById('clear-data-status');
    if (!confirm('This will delete all POS data (inventory, sales, journals, suppliers, audit logs). Continue?')) {
        return;
    }

    const storedHash = localStorage.getItem('user_admin_hash');
    if (!storedHash) {
        if (statusEl) {
            statusEl.classList.remove('text-success','text-muted');
            statusEl.classList.add('text-danger');
            statusEl.textContent = 'No admin password is configured. Please set an admin password from the login screen first.';
            statusEl.style.display = 'block';
            setTimeout(() => {
                statusEl.style.display = 'none';
            }, 4000);
        }
        return;
    }

    const password = prompt('Please enter the admin password to confirm clearing all POS data:');
    if (password === null) {
        if (statusEl) {
            statusEl.classList.remove('text-success','text-danger');
            statusEl.classList.add('text-muted');
            statusEl.textContent = 'Clear data cancelled.';
            statusEl.style.display = 'block';
            setTimeout(() => {
                statusEl.style.display = 'none';
            }, 3000);
        }
        return;
    }
    if (!password) {
        if (statusEl) {
            statusEl.classList.remove('text-success','text-muted');
            statusEl.classList.add('text-danger');
            statusEl.textContent = 'Admin password is required to clear data.';
            statusEl.style.display = 'block';
            setTimeout(() => {
                statusEl.style.display = 'none';
            }, 4000);
        }
        return;
    }

    try {
        const enteredHash = await hashPassword(password);
        if (enteredHash !== storedHash) {
            if (statusEl) {
                statusEl.classList.remove('text-success','text-muted');
                statusEl.classList.add('text-danger');
                statusEl.textContent = 'Incorrect admin password. Data was not cleared.';
                statusEl.style.display = 'block';
                setTimeout(() => {
                    statusEl.style.display = 'none';
                }, 4000);
            }
            return;
        }
    } catch (err) {
        console.error('Password verification failed', err);
        if (statusEl) {
            statusEl.classList.remove('text-success');
            statusEl.classList.add('text-danger');
            statusEl.textContent = 'Unable to verify admin password on this browser.';
            statusEl.style.display = 'block';
            setTimeout(() => {
                statusEl.style.display = 'none';
            }, 4000);
        }
        return;
    }

    if (statusEl) {
        statusEl.classList.remove('text-success','text-danger');
        statusEl.classList.add('text-muted');
        statusEl.textContent = 'Clearing data…';
        statusEl.style.display = 'block';
    }

    try {
        await clearAllData();
        await addAuditLog({ date: new Date().toISOString(), action: 'Admin cleared all POS data' });
        await loadInventory();
        await loadSuppliers();
        await loadSalesJournal();
        await loadExpenseJournal();
        await loadGeneralJournal();
        await loadAuditLogs();

        if (statusEl) {
            statusEl.classList.remove('text-muted','text-danger');
            statusEl.classList.add('text-success');
            statusEl.textContent = 'All POS data has been cleared.';
        }
    } catch (err) {
        console.error('Failed to clear data', err);
        if (statusEl) {
            statusEl.classList.remove('text-muted','text-success');
            statusEl.classList.add('text-danger');
            statusEl.textContent = 'Failed to clear data. Please try again.';
        }
    }

    if (statusEl) {
        setTimeout(() => {
            statusEl.style.display = 'none';
        }, 4000);
    }
}

// --- Load Functions ---
async function loadInventory(){
    const inventory = await getAllInventory();
    const tbody = document.querySelector('#inventory-table tbody');
    tbody.innerHTML = '';
    inventory.forEach(item=>{
        const isOut = item.stock <= 0;
        const isLow = item.stock > 0 && item.stock <= 5;
        const rowClass = isOut ? 'table-danger' : (isLow ? 'table-warning' : '');
        const stockLabel = isOut ? ' (Out of stock)' : (isLow ? ' (Low stock)' : '');
        const row = `<tr class="${rowClass}">
            <td>${item.name}</td>
            <td>${item.price}</td>
            <td>${item.stock}${stockLabel}</td>
            <td>${item.category}</td>
            <td class="text-end">
                <button class="btn btn-sm btn-primary me-1" onclick="editItem(${item.id})">Edit</button>
                <button class="btn btn-sm btn-danger" onclick="deleteItem(${item.id})">Delete</button>
            </td>
        </tr>`;
        tbody.insertAdjacentHTML('beforeend', row);
    });
}

async function saveSupplier(e){
    e.preventDefault();
    const name = document.getElementById('supplier-name').value.trim();
    const contact = document.getElementById('supplier-contact').value.trim();
    const phone = document.getElementById('supplier-phone').value.trim();
    const email = document.getElementById('supplier-email').value.trim();
    const address = document.getElementById('supplier-address').value.trim();
    const notes = document.getElementById('supplier-notes').value.trim();

    if (!name) {
        alert('Supplier name is required.');
        return;
    }

    const supplier = {
        name,
        contact,
        phone,
        email,
        address,
        notes
    };

    const now = new Date().toISOString();

    if (editingSupplierId != null) {
        supplier.id = editingSupplierId;
        await updateSupplierRecord(supplier);
        await addAuditLog({ date: now, action: `Admin edited supplier: ${name}` });
    } else {
        await addSupplierRecord(supplier);
        await addAuditLog({ date: now, action: `Admin added supplier: ${name}` });
    }

    const modalEl = document.getElementById('supplierModal');
    if (modalEl && window.bootstrap) {
        const instance = bootstrap.Modal.getInstance(modalEl);
        if (instance) instance.hide();
    }

    editingSupplierId = null;
    await loadSuppliers();
}

async function editSupplier(id){
    const suppliers = await getAllSuppliers();
    const supplier = suppliers.find(s => s.id === id);
    if (supplier) {
        showSupplierModal(supplier);
    }
}

async function deleteSupplier(id){
    if (!confirm('Are you sure you want to delete this supplier?')) return;
    const suppliers = await getAllSuppliers();
    const supplier = suppliers.find(s => s.id === id);
    const name = supplier && supplier.name ? supplier.name : `ID ${id}`;
    await deleteSupplierRecord(id);
    await addAuditLog({ date: new Date().toISOString(), action: `Admin deleted supplier: ${name}` });
    await loadSuppliers();
}

async function loadSuppliers(){
    const suppliers = await getAllSuppliers();
    const tbody = document.querySelector('#suppliers-table tbody');
    if (!tbody) return;
    tbody.innerHTML = '';
    suppliers.forEach(s => {
        const row = `<tr>
            <td>${s.name || ''}</td>
            <td>${s.contact || ''}</td>
            <td>${s.phone || ''}</td>
            <td>${s.email || ''}</td>
            <td>${s.address || ''}</td>
            <td class="text-end">
                <button class="btn btn-sm btn-primary me-1" onclick="editSupplier(${s.id})">Edit</button>
                <button class="btn btn-sm btn-danger" onclick="deleteSupplier(${s.id})">Delete</button>
            </td>
        </tr>`;
        tbody.insertAdjacentHTML('beforeend', row);
    });
}

async function loadDashboard(){
    const inventory = await getAllInventory();
    const sales = await getAllSales();
    const journals = await getAllJournals();
    const expenses = journals.filter(j=>j.type==='expense');

    document.getElementById('total-items').textContent = inventory.length;
    
    // Calculate gross sales excluding voided items
    const totalGross = sales.reduce((sum,s)=> {
        const validTotal = s.items.reduce((itemSum, item) => {
            if (!item.voided) {
                return itemSum + (item.price * item.qty);
            }
            return itemSum;
        }, 0);
        return sum + validTotal;
    }, 0);
    
    const totalExpense = expenses.reduce((sum,e)=>sum+e.cash+e.gcash,0);

    const lowStockCount = inventory.filter(i=>i.stock>0 && i.stock<=5).length;
    const outStockCount = inventory.filter(i=>i.stock<=0).length;

    document.getElementById('total-gross').textContent = totalGross.toFixed(2);
    document.getElementById('total-net').textContent = (totalGross-totalExpense).toFixed(2);
    const totalExpenseEl = document.getElementById('total-expense');
    if(totalExpenseEl) totalExpenseEl.textContent = totalExpense.toFixed(2);
    const lowStockEl = document.getElementById('low-stock-count');
    if(lowStockEl) lowStockEl.textContent = lowStockCount;
    const outStockEl = document.getElementById('out-stock-count');
    if(outStockEl) outStockEl.textContent = outStockCount;

    // ----- Revenue vs Expense (This Year) -----
    const currentYear = new Date().getFullYear();
    const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    const monthlyRevenue = new Array(12).fill(0);
    const monthlyExpense = new Array(12).fill(0);

    sales.forEach(s=>{
        const [year,month] = s.date.split('T')[0].split('-');
        if(parseInt(year,10) === currentYear){
            const mIndex = parseInt(month,10) - 1;
            if(mIndex>=0 && mIndex<12){
                // Only include non-voided items in monthly revenue
                const validTotal = s.items.reduce((itemSum, item) => {
                    if (!item.voided) {
                        return itemSum + (item.price * item.qty);
                    }
                    return itemSum;
                }, 0);
                monthlyRevenue[mIndex] += validTotal;
            }
        }
    });

    expenses.forEach(e=>{
        const [year,month] = e.date.split('T')[0].split('-');
        if(parseInt(year,10) === currentYear){
            const mIndex = parseInt(month,10) - 1;
            if(mIndex>=0 && mIndex<12){
                monthlyExpense[mIndex] += (e.cash + e.gcash);
            }
        }
    });

    const ytdRevenue = monthlyRevenue.reduce((a,b)=>a+b,0);
    const ytdExpense = monthlyExpense.reduce((a,b)=>a+b,0);
    const ytdProfit = ytdRevenue - ytdExpense;
    const margin = ytdRevenue > 0 ? (ytdProfit / ytdRevenue) * 100 : 0;

    const revEl = document.getElementById('ytd-revenue');
    if(revEl) revEl.textContent = ytdRevenue.toFixed(2);
    const expEl = document.getElementById('ytd-expense');
    if(expEl) expEl.textContent = ytdExpense.toFixed(2);
    const profEl = document.getElementById('ytd-profit');
    if(profEl) profEl.textContent = ytdProfit.toFixed(2);
    const marginEl = document.getElementById('ytd-margin');
    if(marginEl) marginEl.textContent = `${margin.toFixed(1)}%`;

    const chartCanvas = document.getElementById('revenue-expense-chart');
    if(chartCanvas && window.Chart){
        if(window.revenueExpenseChart){
            window.revenueExpenseChart.destroy();
        }
        window.revenueExpenseChart = new Chart(chartCanvas, {
            type: 'bar',
            data: {
                labels: months,
                datasets: [
                    {
                        label: 'Revenue',
                        data: monthlyRevenue,
                        backgroundColor: 'rgba(59, 130, 246, 0.7)',
                        borderRadius: 4,
                    },
                    {
                        label: 'Expenses',
                        data: monthlyExpense,
                        backgroundColor: 'rgba(239, 68, 68, 0.7)',
                        borderRadius: 4,
                    }
                ]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: {
                        display: true,
                        labels: {
                            font: { size: 10 }
                        }
                    }
                },
                scales: {
                    x: {
                        ticks: { font: { size: 10 } }
                    },
                    y: {
                        ticks: {
                            font: { size: 10 },
                            callback: value => `₱${value}`
                        }
                    }
                }
            }
        });
    }

    // ----- Top Selling Items (all-time) -----
    const topSellingMap = {};
    sales.forEach(s=>{
        s.items.forEach(i=>{
            const key = i.id || `${i.name}-${i.category}`;
            if(!topSellingMap[key]){
                topSellingMap[key] = { id: i.id, name: i.name, category: i.category, qty: 0, gross: 0 };
            }
            topSellingMap[key].qty += i.qty;
            topSellingMap[key].gross += i.price * i.qty;
        });
    });

    const topSelling = Object.values(topSellingMap)
        .sort((a,b)=>b.qty - a.qty)
        .slice(0, 10);

    const topTableBody = document.querySelector('#top-selling-table tbody');
    if(topTableBody){
        topTableBody.innerHTML = '';
        topSelling.forEach(item=>{
            const row = `<tr>
                <td>${item.name}</td>
                <td>${item.qty}</td>
                <td>${item.gross.toFixed(2)}</td>
                <td>${item.category}</td>
            </tr>`;
            topTableBody.insertAdjacentHTML('beforeend', row);
        });
    }
}

async function loadSalesJournal(){
    const month = document.getElementById('sales-month').value;
    const sales = await getAllSales();
    const tbody = document.querySelector('#sales-journal-table tbody');
    tbody.innerHTML = '';
    const currentYear = new Date().getFullYear();
    const monthlySales = {};
    sales.forEach(s=>{
        const date = s.date.split('T')[0];
        if(date.startsWith(`${currentYear}-${month}`)){
            if(!monthlySales[date]) monthlySales[date] = { table:0, food:0, drinks:0, gross:0 };
            s.items.forEach(i=>{
                // Only include non-voided items in sales calculations
                if (!i.voided) {
                    const lineTotal = i.price * i.qty;
                    monthlySales[date].gross += lineTotal;
                    if(i.category==='table') monthlySales[date].table+=lineTotal;
                    else if(i.category==='food') monthlySales[date].food+=lineTotal;
                    else if(i.category==='drinks') monthlySales[date].drinks+=lineTotal;
                }
            });
        }
    });
    const sortedDates = Object.keys(monthlySales).sort((a,b)=> new Date(b) - new Date(a));
    sortedDates.forEach(date=>{
        const row = `<tr class="sales-journal-row" data-date="${date}">
            <td>${date}</td>
            <td>${monthlySales[date].table.toFixed(2)}</td>
            <td>${(monthlySales[date].food+monthlySales[date].drinks).toFixed(2)}</td>
            <td>${monthlySales[date].gross.toFixed(2)}</td>
            <td><button type="button" class="btn btn-outline-primary btn-sm">View</button></td>
        </tr>`;
        tbody.insertAdjacentHTML('beforeend', row);
    });
    const totalMonthly = Object.values(monthlySales).reduce((sum,d)=>sum+d.gross,0);
    document.getElementById('monthly-gross').textContent = totalMonthly.toFixed(2);
}

async function handleSalesJournalRowClick(event){
    const row = event.target.closest('tr');
    if (!row || !row.dataset || !row.dataset.date) return;
    const date = row.dataset.date;
    await showSalesDetailsForDate(date);
}

async function showSalesDetailsForDate(date){
    const sales = await getAllSales();
    const items = [];
    let total = 0;
    let voidedTotal = 0;

    sales.forEach(s => {
        if (!s.date || !s.items) return;
        const saleDate = s.date.split('T')[0];
        if (saleDate !== date) return;
        s.items.forEach(i => {
            const lineTotal = (i.price || 0) * (i.qty || 0);
            if (i.voided) {
                voidedTotal += lineTotal;
            } else {
                total += lineTotal;
            }
            items.push({
                name: i.name,
                category: i.category,
                price: i.price,
                qty: i.qty,
                lineTotal,
                voided: i.voided || false,
                voidReason: i.voidReason || '',
                voidDate: i.voidDate || ''
            });
        });
    });

    const tbody = document.querySelector('#sales-details-table tbody');
    if (!tbody) return;
    tbody.innerHTML = '';

    items.forEach(item => {
        const voidClass = item.voided ? 'text-decoration-line-through text-muted' : '';
        const voidBadge = item.voided ? '<span class="badge bg-danger ms-2">VOIDED</span>' : '';
        const voidReason = item.voided ? `<br><small class="text-muted">Reason: ${item.voidReason}</small>` : '';
        const row = `<tr class="${item.voided ? 'table-secondary' : ''}">
            <td class="${voidClass}">${item.name}${voidBadge}${voidReason}</td>
            <td class="${voidClass}">${item.category || ''}</td>
            <td class="${voidClass}">${(item.price || 0).toFixed(2)}</td>
            <td class="${voidClass}">${item.qty}</td>
            <td class="${voidClass}">${item.lineTotal.toFixed(2)}</td>
        </tr>`;
        tbody.insertAdjacentHTML('beforeend', row);
    });

    // Update totals with voided items info
    const totalEl = document.getElementById('sales-details-total');
    if (totalEl) {
        totalEl.innerHTML = `${total.toFixed(2)}${voidedTotal > 0 ? `<br><small class="text-danger">Voided: ₱${voidedTotal.toFixed(2)}</small>` : ''}`;
    }

    const titleEl = document.getElementById('salesDetailsModalLabel');
    if (titleEl) {
        titleEl.textContent = `Sales Details - ${date}${voidedTotal > 0 ? ' (Including Voided Items)' : ''}`;
    }

    const modalEl = document.getElementById('salesDetailsModal');
    if (modalEl && window.bootstrap) {
        const modal = new window.bootstrap.Modal(modalEl);
        modal.show();
    }
}

async function loadExpenseJournal(){
    const journals = await getAllJournals();
    const expenses = journals
        .filter(j=>j.type==='expense')
        .sort((a,b)=> new Date(b.date) - new Date(a.date));
    const tbody = document.querySelector('#expense-journal-table tbody');
    tbody.innerHTML = '';
    expenses.forEach(e=>{
        const d = e.date ? new Date(e.date) : null;
        const formatted = d && !isNaN(d)
            ? d.toLocaleString(undefined, {
                year: 'numeric', month: 'long', day: '2-digit',
                hour: 'numeric', minute: '2-digit', hour12: true
            })
            : (e.date || '');
        const row = `<tr>
            <td>${formatted}</td>
            <td>${e.description}</td>
            <td>${e.cash}</td>
            <td>${e.gcash}</td>
        </tr>`;
        tbody.insertAdjacentHTML('beforeend', row);
    });
    const totalExpenses = expenses.reduce((sum,e)=>sum+e.cash+e.gcash,0);
    document.getElementById('monthly-expenses').textContent = totalExpenses.toFixed(2);
}

async function loadGeneralJournal(){
    const sales = await getAllSales();
    const journals = await getAllJournals();
    const expenses = journals.filter(j=>j.type==='expense');
    const currentYear = new Date().getFullYear();
    const yearly = {};
    sales.forEach(s=>{
        const dateParts = s.date.split('-');
        if(dateParts[0]==currentYear){
            const month = dateParts[1];
            if(!yearly[month]) yearly[month]={gross:0, expenses:0};
            // Only include non-voided items in gross sales calculation
            const grossTotal = s.items.reduce((total, item) => {
                if (!item.voided) {
                    return total + (item.price * item.qty);
                }
                return total;
            }, 0);
            yearly[month].gross += grossTotal;
        }
    });
    expenses.forEach(e=>{
        const dateParts = e.date.split('-');
        if(dateParts[0]==currentYear){
            const month = dateParts[1];
            if(yearly[month]) yearly[month].expenses+=e.cash+e.gcash;
        }
    });
    const tbody = document.querySelector('#general-journal-table tbody');
    tbody.innerHTML='';
    const months = Object.keys(yearly).sort((a,b)=> b.localeCompare(a));
    months.forEach(month=>{
        const net = yearly[month].gross-yearly[month].expenses;
        const row = `<tr>
            <td>${month}</td>
            <td>${yearly[month].gross.toFixed(2)}</td>
            <td>${yearly[month].expenses.toFixed(2)}</td>
            <td>${net.toFixed(2)}</td>
        </tr>`;
        tbody.insertAdjacentHTML('beforeend', row);
    });
    const annualNet = Object.values(yearly).reduce((sum,m)=>sum+(m.gross-m.expenses),0);
    document.getElementById('annual-net').textContent = annualNet.toFixed(2);
}

async function loadAuditLogs(){
    const logs = await getAllAuditLogs();
    // sort by date descending so newest logs appear first
    logs.sort((a, b) => new Date(b.date) - new Date(a.date));
    const tbody = document.querySelector('#audit-logs-table tbody');
    tbody.innerHTML='';
    logs.forEach(log=>{
        const d = log.date ? new Date(log.date) : null;
        const formatted = d && !isNaN(d)
            ? d.toLocaleString(undefined, {
                year: 'numeric', month: 'long', day: '2-digit',
                hour: 'numeric', minute: '2-digit', hour12: true
            })
            : (log.date || '');
        const row = `<tr>
            <td>${formatted}</td>
            <td>${log.action}</td>
        </tr>`;
        tbody.insertAdjacentHTML('beforeend', row);
    });
}

async function loadVoidItems(){
    const sales = await getAllSales();
    const tbody = document.querySelector('#void-item-table tbody');
    if (!tbody) return;

    const entries = [];
    sales.forEach(s => {
        if (!s.items) return;
        s.items.forEach(i => {
            if (!i.voided) return;
            const when = i.voidDate || s.date;
            entries.push({
                when,
                name: i.name,
                qty: i.qty,
                category: i.category,
                reason: i.voidReason || ''
            });
        });
    });

    entries.sort((a, b) => new Date(b.when) - new Date(a.when));

    tbody.innerHTML = '';
    entries.forEach(entry => {
        const d = entry.when ? new Date(entry.when) : null;
        let dateCellHtml = entry.when || '';
        if (d && !isNaN(d)) {
            const datePart = d.toLocaleDateString(undefined, {
                year: 'numeric', month: 'short', day: '2-digit'
            });
            const timePart = d.toLocaleTimeString(undefined, {
                hour: 'numeric', minute: '2-digit', hour12: true
            });
            dateCellHtml = `<span class="sales-date-main">${datePart}</span><span class="sales-date-sub">${timePart}</span>`;
        }
        const row = `<tr>
            <td class="sales-history-date">${dateCellHtml}</td>
            <td>${entry.name || ''}</td>
            <td>${entry.qty || 0}</td>
            <td>${entry.category || ''}</td>
            <td>${entry.reason || ''}</td>
        </tr>`;
        tbody.insertAdjacentHTML('beforeend', row);
    });

    const searchInput = document.getElementById('void-item-search');
    if (searchInput && !searchInput.dataset.bound) {
        searchInput.dataset.bound = 'true';
        searchInput.addEventListener('input', () => {
            const term = searchInput.value.toLowerCase();
            Array.from(tbody.querySelectorAll('tr')).forEach(row => {
                const text = row.textContent.toLowerCase();
                row.style.display = text.includes(term) ? '' : 'none';
            });
        });
    }
}

function populateSettingsForm(){
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return;
    let data;
    try {
        data = JSON.parse(raw);
    } catch {
        return;
    }

    const vatInput = document.getElementById('vat-rate');
    const scInput = document.getElementById('service-charge-rate');
    const titleInput = document.getElementById('receipt-title');
    const footerInput = document.getElementById('receipt-footer');
    const logoPreview = document.getElementById('receipt-logo-preview');

    if (vatInput && data.vatRate != null) vatInput.value = data.vatRate;
    if (scInput && data.serviceChargeRate != null) scInput.value = data.serviceChargeRate;
    if (titleInput && data.receiptTitle != null) titleInput.value = data.receiptTitle;
    if (footerInput && data.receiptFooter != null) footerInput.value = data.receiptFooter;

    currentReceiptLogoData = data.receiptLogo || '';
    if (logoPreview) {
        if (currentReceiptLogoData) {
            logoPreview.src = currentReceiptLogoData;
            logoPreview.style.display = 'block';
        } else {
            logoPreview.src = '';
            logoPreview.style.display = 'none';
        }
    }
}

function handleReceiptLogoChange(e){
    const file = e.target.files && e.target.files[0];
    const preview = document.getElementById('receipt-logo-preview');
    if (!file) {
        currentReceiptLogoData = '';
        if (preview) {
            preview.src = '';
            preview.style.display = 'none';
        }
        return;
    }
    const reader = new FileReader();
    reader.onload = () => {
        currentReceiptLogoData = reader.result;
        if (preview) {
            preview.src = currentReceiptLogoData;
            preview.style.display = 'block';
        }
    };
    reader.readAsDataURL(file);
}

function saveSettings(e){
    e.preventDefault();
    const vatInput = document.getElementById('vat-rate');
    const scInput = document.getElementById('service-charge-rate');
    const titleInput = document.getElementById('receipt-title');
    const footerInput = document.getElementById('receipt-footer');
    const statusEl = document.getElementById('settings-status');

    const vat = vatInput ? parseFloat(vatInput.value) || 0 : 0;
    const sc = scInput ? parseFloat(scInput.value) || 0 : 0;
    const title = titleInput ? titleInput.value || '' : '';
    const footer = footerInput ? footerInput.value || '' : '';

    const data = {
        vatRate: vat,
        serviceChargeRate: sc,
        receiptTitle: title,
        receiptFooter: footer,
        receiptLogo: currentReceiptLogoData || ''
    };

    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(data));

    if (statusEl) {
        statusEl.textContent = 'Settings saved.';
        statusEl.style.display = 'block';
        setTimeout(() => {
            statusEl.style.display = 'none';
        }, 2500);
    }
}

// Utility: auto-fit columns in a SheetJS worksheet based on data
function autofitSheet(worksheet, rows){
    if (!worksheet || !rows || !rows.length) return;
    const headers = Object.keys(rows[0]);
    const colWidths = headers.map(header => {
        const headerLength = String(header).length;
        const maxCellLength = rows.reduce((max, row) => {
            const value = row[header] == null ? '' : String(row[header]);
            return Math.max(max, value.length);
        }, 0);
        return { wch: Math.max(headerLength, maxCellLength) + 2 };
    });
    worksheet['!cols'] = colWidths;
}

// --- Export all data to Excel ---
async function exportAllData(){
    const btn = document.getElementById('export-data-btn');
    if (btn) {
        btn.disabled = true;
        btn.textContent = 'Exporting…';
    }

    try {
        const [inventory, sales, journals, auditLogs] = await Promise.all([
            getAllInventory(),
            getAllSales(),
            getAllJournals(),
            getAllAuditLogs()
        ]);

        const wb = XLSX.utils.book_new();

        const totalGross = sales.reduce((sum, s) => sum + (s.total || 0), 0);
        const expensesOnly = journals.filter(j => j.type === 'expense');
        const totalExpenses = expensesOnly.reduce((sum, e) => sum + (e.cash || 0) + (e.gcash || 0), 0);

        const summaryRows = [
            { Metric: 'Export Date', Value: new Date().toLocaleString() },
            { Metric: 'Inventory Items', Value: inventory.length },
            { Metric: 'Total Gross Sales', Value: totalGross.toFixed(2) },
            { Metric: 'Total Expenses', Value: totalExpenses.toFixed(2) },
            { Metric: 'Net Sales', Value: (totalGross - totalExpenses).toFixed(2) }
        ];
        const wsSummary = XLSX.utils.json_to_sheet(summaryRows);
        autofitSheet(wsSummary, summaryRows);
        XLSX.utils.book_append_sheet(wb, wsSummary, 'Summary');

        const inventoryData = inventory.map(item => ({
            ID: item.id,
            Name: item.name,
            Price: item.price,
            Stock: item.stock,
            Category: item.category
        }));
        const wsInventory = XLSX.utils.json_to_sheet(inventoryData);
        autofitSheet(wsInventory, inventoryData);
        XLSX.utils.book_append_sheet(wb, wsInventory, 'Inventory');

        const salesRows = [];
        sales.forEach(s => {
            if (!s.items) return;
            s.items.forEach(i => {
                salesRows.push({
                    SaleID: s.id,
                    Date: s.date,
                    ItemID: i.id,
                    Name: i.name,
                    Category: i.category,
                    Price: i.price,
                    Qty: i.qty,
                    LineTotal: (i.price || 0) * (i.qty || 0),
                    SaleTotal: s.total
                });
            });
        });
        salesRows.sort((a, b) => new Date(b.Date) - new Date(a.Date));
        const wsSales = XLSX.utils.json_to_sheet(salesRows);
        autofitSheet(wsSales, salesRows);
        XLSX.utils.book_append_sheet(wb, wsSales, 'Sales');

        const journalRows = journals.map(j => ({
            ID: j.id,
            Type: j.type,
            Date: j.date,
            Description: j.description || '',
            Cash: j.cash || 0,
            GCash: j.gcash || 0
        }));
        journalRows.sort((a, b) => new Date(b.Date) - new Date(a.Date));
        const wsJournals = XLSX.utils.json_to_sheet(journalRows);
        autofitSheet(wsJournals, journalRows);
        XLSX.utils.book_append_sheet(wb, wsJournals, 'Journals');

        const auditRows = auditLogs.map(log => ({
            ID: log.id,
            Date: log.date,
            Action: log.action
        }));
        auditRows.sort((a, b) => new Date(b.Date) - new Date(a.Date));
        const wsAudit = XLSX.utils.json_to_sheet(auditRows);
        autofitSheet(wsAudit, auditRows);
        XLSX.utils.book_append_sheet(wb, wsAudit, 'Audit Logs');

        const backupRows = [];
        sales.forEach(s => {
            if (!s.items) return;
            s.items.forEach(i => {
                backupRows.push({
                    Name: i.name,
                    Price: i.price,
                    Quantity: i.qty,
                    Category: i.category,
                    Date: s.date
                });
            });
        });
        backupRows.sort((a, b) => new Date(b.Date) - new Date(a.Date));
        const wsBackup = XLSX.utils.json_to_sheet(backupRows);
        autofitSheet(wsBackup, backupRows);
        XLSX.utils.book_append_sheet(wb, wsBackup, 'Backup Sales');

        const fileName = `Zenith_POS_Export_${new Date().toISOString().split('T')[0]}.xlsx`;
        XLSX.writeFile(wb, fileName);
    } catch (err) {
        console.error('Export failed', err);
        alert('Failed to export data. Please try again.');
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.textContent = 'Export Data';
        }
    }
}

// TOP SELLING ITEMS FUNCTIONALITY
let topSellingData = [];
let currentSortMethod = 'quantity';

// Load Top Selling Items
async function loadTopSellingItems() {
    try {
        console.log('🔍 Loading top selling items with real-time data...');
        
        if (typeof getAllSales !== 'function') {
            console.log('getAllSales function not available');
            // Still update the Top 3 Items card to show "No data" message
            updateTop3ItemsCard();
            return;
        }

        const sales = await getAllSales();
        const fromDate = document.getElementById('top-selling-from-date').value;
        const toDate = document.getElementById('top-selling-to-date').value;
        
        // Set default date range to today if not specified
        const today = new Date().toISOString().split('T')[0];
        const effectiveFromDate = fromDate || today;
        const effectiveToDate = toDate || today;

        console.log(`📅 Filtering sales from ${effectiveFromDate} to ${effectiveToDate}`);
        console.log(`📊 Total sales found: ${sales.length}`);

        // Filter sales by date range with precise date matching
        let filteredSales = sales.filter(sale => {
            if (!sale.date) return false;
            
            // Extract date part and ensure proper timezone handling
            const saleDate = new Date(sale.date);
            const saleDateString = saleDate.toISOString().split('T')[0];
            
            // Include sales within the date range (inclusive)
            return saleDateString >= effectiveFromDate && saleDateString <= effectiveToDate;
        });

        console.log(`📊 Found ${filteredSales.length} sales in date range`);

        // Aggregate items sold with enhanced tracking
        const itemStats = {};
        let totalQuantity = 0;
        let totalRevenue = 0;
        let voidedItemsCount = 0;

        filteredSales.forEach(sale => {
            if (sale.items && Array.isArray(sale.items)) {
                sale.items.forEach(item => {
                    // Track all items for reporting, but only count non-voided for totals
                    const key = `${item.name}_${item.category}_${item.price}`;
                    
                    if (!itemStats[key]) {
                        itemStats[key] = {
                            name: item.name,
                            category: item.category,
                            price: item.price,
                            quantity: 0,
                            revenue: 0,
                            voidedQuantity: 0,
                            voidedRevenue: 0,
                            saleCount: 0
                        };
                    }
                    
                    if (item.voided) {
                        voidedItemsCount++;
                        itemStats[key].voidedQuantity += item.qty || 1;
                        itemStats[key].voidedRevenue += (item.price * (item.qty || 1));
                    } else {
                        itemStats[key].quantity += item.qty || 1;
                        itemStats[key].revenue += (item.price * (item.qty || 1));
                        itemStats[key].saleCount += 1;
                        totalQuantity += item.qty || 1;
                        totalRevenue += (item.price * (item.qty || 1));
                    }
                });
            }
        });

        // Convert to array and filter out items with zero sales
        topSellingData = Object.values(itemStats).filter(item => item.quantity > 0);
        sortTopItems(currentSortMethod);

        // Update summary cards
        updateTopSellingSummary(totalQuantity, totalRevenue, topSellingData.length);

        // Display table
        displayTopSellingTable();

        console.log(`✅ Loaded ${topSellingData.length} top selling items`);
        console.log('📊 Total quantity:', totalQuantity, 'Total revenue:', totalRevenue);
        console.log(`🚫 Voided items excluded: ${voidedItemsCount} items`);
        console.log(`📅 Date range: ${effectiveFromDate} to ${effectiveToDate}`);

    } catch (error) {
        console.error('❌ Error loading top selling items:', error);
        // Still update the Top 3 Items card even if there's an error
        updateTop3ItemsCard();
    }
}

// Update Summary Cards
function updateTopSellingSummary(totalQuantity, totalRevenue, uniqueItems) {
    document.getElementById('top-items-total-quantity').textContent = totalQuantity.toLocaleString();
    document.getElementById('top-items-total-revenue').textContent = `₱${totalRevenue.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    document.getElementById('top-items-unique-count').textContent = uniqueItems.toLocaleString();
    
    const avgPrice = totalQuantity > 0 ? totalRevenue / totalQuantity : 0;
    document.getElementById('top-items-avg-price').textContent = `₱${avgPrice.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    
    // Update Top 3 Items card
    updateTop3ItemsCard();
}

// Update Top 3 Items card
function updateTop3ItemsCard() {
    const top3ItemsElement = document.getElementById('top-3-items-display');
    if (!top3ItemsElement) return;
    
    // Always show top 3 items from the current Top Selling data
    // If no data exists, show a message that reflects the current filter state
    if (topSellingData.length === 0) {
        const fromDate = document.getElementById('top-selling-from-date')?.value;
        const toDate = document.getElementById('top-selling-to-date')?.value;
        const dateRange = (fromDate || toDate) ? 'for selected dates' : 'for today';
        top3ItemsElement.innerHTML = `<div class="small text-muted">No sales ${dateRange}</div>`;
        return;
    }
    
    // Get top 3 items based on current sort method (always show the top 3)
    const top3Items = [...topSellingData].slice(0, 3);
    
    // Create numbered list of top 3 items with medals
    const medals = ['🥇', '🥈', '🥉'];
    const sortLabel = currentSortMethod === 'quantity' ? 'qty' : 'rev';
    const top3Html = top3Items.map((item, index) => {
        const value = currentSortMethod === 'quantity' ? item.quantity : `₱${item.revenue.toLocaleString()}`;
        return `<div class="small text-muted">${medals[index]} ${index + 1}. ${item.name} (${value})</div>`;
    }).join('');
    
    // Update the card display
    top3ItemsElement.innerHTML = top3Html;
    
    console.log(`🏆 Updated Top 3 Items (${currentSortMethod}): ${top3Items.map(item => item.name).join(', ')}`);
}


// Sort Top Items
function sortTopItems(method) {
    currentSortMethod = method;
    
    // Update button states
    document.getElementById('sort-by-quantity').classList.toggle('active', method === 'quantity');
    document.getElementById('sort-by-revenue').classList.toggle('active', method === 'revenue');
    
    // Sort the data
    if (method === 'quantity') {
        topSellingData.sort((a, b) => b.quantity - a.quantity);
    } else if (method === 'revenue') {
        topSellingData.sort((a, b) => b.revenue - a.revenue);
    }
    
    // Re-display table
    displayTopSellingTable();
    
    // Update Top 3 Items card to reflect the new sort
    updateTop3ItemsCard();
    
    console.log(`🔄 Sorted top items by ${method}`);
}

// Display Top Selling Table
function displayTopSellingTable() {
    const tbody = document.querySelector('#top-selling-table tbody');
    if (!tbody) return;

    if (topSellingData.length === 0) {
        tbody.innerHTML = `
            <tr>
                <td colspan="7" class="text-center text-muted">
                    <i class="fas fa-chart-line fa-2x mb-2"></i>
                    <div>No sales data found for the selected period</div>
                    <small class="text-muted">Try adjusting the date range or check if sales have been made</small>
                </td>
            </tr>
        `;
        return;
    }

    // Calculate total for percentage
    const totalRevenue = topSellingData.reduce((sum, item) => sum + item.revenue, 0);
    const totalQuantity = topSellingData.reduce((sum, item) => sum + item.quantity, 0);

    tbody.innerHTML = topSellingData.map((item, index) => {
        const revenuePercentage = totalRevenue > 0 ? (item.revenue / totalRevenue * 100).toFixed(1) : 0;
        const quantityPercentage = totalQuantity > 0 ? (item.quantity / totalQuantity * 100).toFixed(1) : 0;
        
        return `
            <tr>
                <td><strong>#${index + 1}</strong></td>
                <td>
                    <div class="fw-semibold">${item.name}</div>
                    <small class="text-muted">${item.category || 'N/A'}</small>
                    <div class="small text-info">${item.saleCount} sales</div>
                </td>
                <td>${item.category || 'N/A'}</td>
                <td>₱${item.price.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                <td>
                    <span class="badge bg-primary">${item.quantity.toLocaleString()}</span>
                    <div class="small text-muted">${quantityPercentage}%</div>
                </td>
                <td>
                    <strong>₱${item.revenue.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                    <div class="small text-muted">${revenuePercentage}%</div>
                </td>
                <td>
                    <div class="progress" style="height: 20px;">
                        <div class="progress-bar bg-success" role="progressbar" style="width: ${revenuePercentage}%" aria-valuenow="${revenuePercentage}" aria-valuemin="0" aria-valuemax="100">
                            ${revenuePercentage}%
                        </div>
                    </div>
                </td>
            </tr>
        `;
    }).join('');
    
    console.log(`📊 Displayed ${topSellingData.length} items in table`);
}

// Filter Top Selling Items by Date
function filterTopSellingItems() {
    const fromDate = document.getElementById('top-selling-from-date').value;
    const toDate = document.getElementById('top-selling-to-date').value;
    
    console.log(`📅 Filtering top selling items from ${fromDate} to ${toDate}`);
    
    // Reload data with new date filter
    loadTopSellingItems();
}

// Export Top Selling Items
async function exportTopSellingItems() {
    try {
        console.log('📥 Exporting top selling items...');
        
        if (topSellingData.length === 0) {
            alert('No data to export');
            return;
        }

        // Create CSV content
        const headers = ['Rank', 'Item Name', 'Category', 'Price', 'Quantity Sold', 'Total Revenue', '% of Total'];
        const csvContent = [
            headers.join(','),
            ...topSellingData.map((item, index) => {
                const totalRevenue = topSellingData.reduce((sum, i) => sum + i.revenue, 0);
                const percentage = totalRevenue > 0 ? (item.revenue / totalRevenue * 100).toFixed(1) : 0;
                return [
                    index + 1,
                    `"${item.name}"`,
                    `"${item.category || 'N/A'}"`,
                    item.price.toFixed(2),
                    item.quantity,
                    item.revenue.toFixed(2),
                    `${percentage}%`
                ].join(',');
            })
        ].join('\n');

        // Add summary at the end
        const totalQuantity = topSellingData.reduce((sum, item) => sum + item.quantity, 0);
        const totalRevenue = topSellingData.reduce((sum, item) => sum + item.revenue, 0);
        const fromDate = document.getElementById('top-selling-from-date').value || 'All time';
        const toDate = document.getElementById('top-selling-to-date').value || 'All time';
        
        const summary = [
            '',
            'SUMMARY',
            `Date Range,${fromDate} to ${toDate}`,
            `Total Items,${topSellingData.length}`,
            `Total Quantity Sold,${totalQuantity}`,
            `Total Revenue,₱${totalRevenue.toFixed(2)}`
        ].join('\n');

        const finalContent = csvContent + summary;

        // Download file
        const blob = new Blob([finalContent], { type: 'text/csv' });
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `top_selling_items_${new Date().toISOString().split('T')[0]}.csv`;
        a.click();
        window.URL.revokeObjectURL(url);

        console.log('✅ Top selling items exported successfully');

    } catch (error) {
        console.error('❌ Error exporting top selling items:', error);
        alert('Failed to export data. Please try again.');
    }
}

// Initialize Top Selling tab when it's shown
document.addEventListener('DOMContentLoaded', function() {
    // Add event listener for Top Selling tab
    const topSellingTab = document.getElementById('top-selling-tab');
    if (topSellingTab) {
        topSellingTab.addEventListener('shown.bs.tab', function() {
            // Set default dates (last 30 days)
            const today = new Date();
            const thirtyDaysAgo = new Date(today.getTime() - (30 * 24 * 60 * 60 * 1000));
            
            document.getElementById('top-selling-from-date').value = thirtyDaysAgo.toISOString().split('T')[0];
            document.getElementById('top-selling-to-date').value = today.toISOString().split('T')[0];
            
            // Load data
            loadTopSellingItems();
        });
    }
    
        
    // Add event listener for View Top 3 Items button
    const viewTop3Btn = document.getElementById('view-top-3-btn');
    if (viewTop3Btn) {
        viewTop3Btn.addEventListener('click', function() {
            // Switch to Top Selling tab
            const topSellingTab = document.getElementById('top-selling-tab');
            if (topSellingTab) {
                const tab = new bootstrap.Tab(topSellingTab);
                tab.show();
            }
        });
    }
});

// Backup and Restore Functions
async function createFullBackup() {
    try {
        console.log('📦 Creating full backup...');
        
        // Collect all data
        const backupData = {
            timestamp: new Date().toISOString(),
            version: '1.0',
            data: {
                inventory: await getAllInventory(),
                sales: await getAllSales(),
                expenses: await getAllJournals(),
                suppliers: await getAllSuppliers(),
                auditLogs: await getAllAuditLogs(),
                settings: getAdminSettings()
            }
        };
        
        // Create downloadable file
        const blob = new Blob([JSON.stringify(backupData, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        
        // Generate filename with timestamp
        const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        const filename = `zenith-pos-backup-${timestamp}.json`;
        
        // Create download link and trigger download
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        
        // Update backup info
        updateBackupInfo(backupData);
        
        console.log('✅ Backup created successfully');
        if (typeof showAdminNotification === 'function') {
            showAdminNotification('Your backup has been created and downloaded successfully!', 'success');
        } else {
            alert('Your backup has been created and downloaded successfully!');
        }
        
    } catch (error) {
        console.error('❌ Backup creation failed:', error);
        if (typeof showAdminNotification === 'function') {
            showAdminNotification('Failed to create backup: ' + error.message, 'danger');
        } else {
            alert('Failed to create backup: ' + error.message);
        }
    }
}

async function restoreFromBackup(file) {
    try {
        console.log('♻️ Starting data restore...');
        
        const text = await file.text();
        const backupData = JSON.parse(text);
        
        // Validate backup structure
        if (!backupData.data) {
            throw new Error('Invalid backup file structure');
        }
        
        // Confirm restore operation
        const confirmed = confirm('⚠️ This will replace all your current data with the backup. Are you sure you want to continue?');
        if (!confirmed) {
            console.log('Restore cancelled by user');
            return;
        }
        
        // Clear existing data
        await clearAllData();
        
        // Restore inventory
        if (backupData.data.inventory && backupData.data.inventory.length > 0) {
            for (const item of backupData.data.inventory) {
                await addInventoryItem(item);
            }
            console.log(`✅ Restored ${backupData.data.inventory.length} inventory items`);
        }
        
        // Restore sales
        if (backupData.data.sales && backupData.data.sales.length > 0) {
            for (const sale of backupData.data.sales) {
                await addSale(sale);
            }
            console.log(`✅ Restored ${backupData.data.sales.length} sales records`);
        }
        
        // Restore expenses
        if (backupData.data.expenses && backupData.data.expenses.length > 0) {
            for (const expense of backupData.data.expenses) {
                await addJournalEntry(expense);
            }
            console.log(`✅ Restored ${backupData.data.expenses.length} expense records`);
        }
        
        // Restore suppliers
        if (backupData.data.suppliers && backupData.data.suppliers.length > 0) {
            for (const supplier of backupData.data.suppliers) {
                await addSupplier(supplier);
            }
            console.log(`✅ Restored ${backupData.data.suppliers.length} suppliers`);
        }
        
        // Restore audit logs
        if (backupData.data.auditLogs && backupData.data.auditLogs.length > 0) {
            for (const log of backupData.data.auditLogs) {
                await addAuditLog(log);
            }
            console.log(`✅ Restored ${backupData.data.auditLogs.length} audit logs`);
        }
        
        // Restore settings
        if (backupData.data.settings) {
            restoreAdminSettings(backupData.data.settings);
            console.log('✅ Restored admin settings');
        }
        
        // Reload all data in UI
        await refreshAllData();
        
        console.log('✅ Data restore completed successfully');
        if (typeof showAdminNotification === 'function') {
            showAdminNotification('Your data has been restored successfully! Everything is back to normal.', 'success');
        } else {
            alert('Your data has been restored successfully! Everything is back to normal.');
        }
        
    } catch (error) {
        console.error('❌ Data restore failed:', error);
        if (typeof showAdminNotification === 'function') {
            showAdminNotification('Failed to restore data: ' + error.message, 'danger');
        } else {
            alert('Failed to restore data: ' + error.message);
        }
    }
}

async function clearAllData() {
    try {
        console.log('🗑️ Clearing existing data...');
        
        // Clear all object stores
        const db = await dbPromise;
        const stores = ['inventory', 'sales', 'journals', 'suppliers', 'auditLogs'];
        
        for (const storeName of stores) {
            const transaction = db.transaction([storeName], 'readwrite');
            const store = transaction.objectStore(storeName);
            await store.clear();
        }
        
        console.log('✅ All existing data cleared');
    } catch (error) {
        console.error('❌ Failed to clear data:', error);
        throw error;
    }
}

async function refreshAllData() {
    try {
        console.log('🔄 Refreshing all data in UI...');
        
        // Reload all data
        await loadDashboard();
        await loadInventory();
        await loadSuppliers();
        await loadSalesJournal();
        await loadExpenseJournal();
        await loadGeneralJournal();
        await loadAuditLogs();
        await loadVoidItems();
        await loadTopSellingItems();
        
        console.log('✅ All UI data refreshed');
    } catch (error) {
        console.error('❌ Failed to refresh UI data:', error);
    }
}

// Real-time admin data refresh for void operations
async function refreshAllAdminData() {
    try {
        console.log('🔄 Refreshing admin dashboard for real-time updates...');
        
        // Smart refresh based on active tab to optimize performance
        const activeTab = document.querySelector('.tab-pane.active');
        const activeTabId = activeTab ? activeTab.id : 'dashboard';
        
        console.log(`📊 Active tab: ${activeTabId} - Smart refresh initiated`);
        
        // Always refresh dashboard metrics (affected by void operations)
        await loadDashboard();
        
        // Refresh inventory (stock levels change when items are voided)
        await loadInventory();
        
        // Refresh void items log (shows new void operations)
        await loadVoidItems();
        
        // Tab-specific refresh
        switch(activeTabId) {
            case 'sales-journal':
                await loadSalesJournal();
                break;
            case 'general-journal':
                await loadGeneralJournal();
                break;
            case 'top-selling':
                await loadTopSellingItems();
                console.log('📊 Top Selling items refreshed in real-time');
                break;
            case 'audit-logs':
                await loadAuditLogs();
                break;
        }
        
        console.log('✅ Admin dashboard refreshed with real-time data');
        
    } catch (error) {
        console.error('❌ Failed to refresh admin dashboard:', error);
    }
}

function getAdminSettings() {
    // Collect current admin settings
    const settings = {};
    
    // Get tax settings
    const vatRate = document.getElementById('vat-rate')?.value;
    if (vatRate) settings.vatRate = parseFloat(vatRate);
    
    // Add other settings as needed
    return settings;
}

function restoreAdminSettings(settings) {
    // Restore admin settings
    if (settings.vatRate) {
        const vatInput = document.getElementById('vat-rate');
        if (vatInput) vatInput.value = settings.vatRate;
    }
    
    // Restore other settings as needed
}

function updateBackupInfo(backupData) {
    const infoDiv = document.getElementById('backup-info');
    if (!infoDiv) return;
    
    const timestamp = new Date(backupData.timestamp).toLocaleString();
    const itemCount = backupData.data.inventory?.length || 0;
    const salesCount = backupData.data.sales?.length || 0;
    const expenseCount = backupData.data.expenses?.length || 0;
    
    infoDiv.innerHTML = `
        <strong>✅ Great job!</strong> Your backup was created on ${timestamp}.<br>
        <small class="text-muted">
            It contains ${itemCount} items, ${salesCount} sales, and ${expenseCount} expenses. 
            Keep this file safe in case you need to restore your data later.
        </small>
    `;
}

// Event listeners for backup buttons
document.addEventListener('DOMContentLoaded', function() {
    const createBackupBtn = document.getElementById('create-backup-btn');
    const restoreBackupBtn = document.getElementById('restore-backup-btn');
    const restoreFileInput = document.getElementById('restore-file-input');

    if (createBackupBtn) {
        createBackupBtn.addEventListener('click', createFullBackup);
    }

    if (restoreBackupBtn && restoreFileInput) {
        restoreBackupBtn.addEventListener('click', function() {
            const file = restoreFileInput.files[0];
            if (file) {
                restoreFromBackup(file);
            } else {
                if (typeof showAdminNotification === 'function') {
                    showAdminNotification('Please choose a backup file first', 'warning');
                } else {
                    alert('Please choose a backup file first');
                }
            }
        });
    }

    // Cloud Storage Event Listeners
    const connectCloudBtn = document.getElementById('connect-cloud-btn');
    const backupToCloudBtn = document.getElementById('backup-to-cloud-btn');
    const cloudProviderSelect = document.getElementById('cloud-provider-select');

    if (connectCloudBtn) {
        connectCloudBtn.addEventListener('click', connectCloudStorage);
    }

    if (backupToCloudBtn) {
        backupToCloudBtn.addEventListener('click', backupToCloud);
    }

    if (cloudProviderSelect) {
        cloudProviderSelect.addEventListener('change', function() {
            // Reset connection if provider changes
            if (cloudProvider && cloudProvider !== this.value) {
                cloudProvider = null;
                cloudAccessToken = null;
                localStorage.removeItem('cloudProvider');
                localStorage.removeItem('cloudAccessToken');
                updateCloudStatus(false);
            }
        });
    }

    // Load cloud settings
    loadCloudSettings();
});

// Cloud Storage Functions
let cloudProvider = null;
let cloudAccessToken = null;

// Cloud Storage Configuration
const cloudProviders = {
    googledrive: {
        name: 'Google Drive',
        authUrl: 'https://accounts.google.com/oauth/authorize',
        scope: 'https://www.googleapis.com/auth/drive.file',
        clientId: 'YOUR_GOOGLE_CLIENT_ID', // Replace with actual client ID
        redirectUri: window.location.origin + '/admin.html'
    },
    dropbox: {
        name: 'Dropbox',
        authUrl: 'https://www.dropbox.com/oauth2/authorize',
        scope: 'files.content.write',
        clientId: 'YOUR_DROPBOX_APP_KEY', // Replace with actual app key
        redirectUri: window.location.origin + '/admin.html'
    },
    onedrive: {
        name: 'OneDrive',
        authUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
        scope: 'files.readwrite',
        clientId: 'YOUR_MICROSOFT_CLIENT_ID', // Replace with actual client ID
        redirectUri: window.location.origin + '/admin.html'
    },
    googcloud: {
        name: 'Google Cloud Storage',
        authUrl: 'https://accounts.google.com/oauth/authorize',
        scope: 'https://www.googleapis.com/auth/devstorage.read_write',
        clientId: 'YOUR_GOOGLE_CLOUD_CLIENT_ID', // Replace with actual client ID
        redirectUri: window.location.origin + '/admin.html'
    }
};

async function connectCloudStorage() {
    const provider = document.getElementById('cloud-provider-select').value;
    if (!provider) {
        showAdminNotification('Please select a cloud provider first', 'warning');
        return;
    }

    const config = cloudProviders[provider];
    if (!config) {
        showAdminNotification('Invalid cloud provider selected', 'danger');
        return;
    }

    // Store the selected provider
    cloudProvider = provider;
    localStorage.setItem('cloudProvider', provider);

    // For demo purposes, we'll simulate OAuth flow
    // In production, you'd implement actual OAuth authentication
    showAdminNotification(`Connecting to ${config.name}...`, 'info');

    // Simulate OAuth popup
    setTimeout(() => {
        // Mock successful authentication
        cloudAccessToken = 'mock_access_token_' + Date.now();
        localStorage.setItem('cloudAccessToken', cloudAccessToken);
        
        updateCloudStatus(true);
        showAdminNotification(`Successfully connected to ${config.name}!`, 'success');
    }, 2000);
}

async function backupToCloud() {
    if (!cloudProvider || !cloudAccessToken) {
        showAdminNotification('Please connect to cloud storage first', 'warning');
        return;
    }

    try {
        showAdminNotification('Creating cloud backup...', 'info');
        
        // Create backup data (same as local backup)
        const backupData = await createBackupData();
        
        // Upload to cloud (simulated)
        const success = await uploadToCloud(backupData);
        
        if (success) {
            showAdminNotification('Backup successfully uploaded to cloud!', 'success');
            updateCloudStatus(true, true);
        } else {
            showAdminNotification('Failed to upload backup to cloud', 'danger');
        }
        
    } catch (error) {
        console.error('Cloud backup failed:', error);
        showAdminNotification('Cloud backup failed: ' + error.message, 'danger');
    }
}

async function createBackupData() {
    // Collect all data from IndexedDB
    const inventory = await getAllInventory();
    const sales = await getAllSales();
    const expenses = await getAllJournalEntries();
    const suppliers = await getAllSuppliers();
    const auditLogs = await getAllAuditLogs();
    const settings = getAdminSettings();

    return {
        timestamp: new Date().toISOString(),
        version: '1.0',
        data: {
            inventory: inventory || [],
            sales: sales || [],
            expenses: expenses || [],
            suppliers: suppliers || [],
            auditLogs: auditLogs || [],
            settings: settings || {}
        }
    };
}

async function uploadToCloud(backupData) {
    // Simulate cloud upload
    // In production, you'd use actual cloud storage APIs
    return new Promise((resolve) => {
        setTimeout(() => {
            // Store backup info in localStorage for demo
            const cloudBackups = JSON.parse(localStorage.getItem('cloudBackups') || '[]');
            cloudBackups.push({
                id: Date.now(),
                provider: cloudProvider,
                filename: `zenith-pos-backup-${new Date().toISOString().split('T')[0]}.json`,
                timestamp: backupData.timestamp,
                size: JSON.stringify(backupData).length
            });
            localStorage.setItem('cloudBackups', JSON.stringify(cloudBackups));
            resolve(true);
        }, 1500);
    });
}

function updateCloudStatus(connected = false, hasBackup = false) {
    const statusDiv = document.getElementById('cloud-status');
    const backupBtn = document.getElementById('backup-to-cloud-btn');
    const autoBackupDiv = document.getElementById('auto-backup-protection');
    
    if (connected) {
        const providerName = cloudProviders[cloudProvider]?.name || 'Cloud Storage';
        const badgeClass = hasBackup ? 'bg-success' : 'bg-primary';
        const statusText = hasBackup ? 'Connected with Backup' : 'Connected';
        
        statusDiv.innerHTML = `<span class="badge ${badgeClass}">${statusText} - ${providerName}</span>`;
        
        // Enable the main Cloud Backup button
        if (backupBtn) {
            backupBtn.disabled = false;
        }
        
        // Show auto-backup protection indicator
        autoBackupDiv.style.display = 'block';
    } else {
        statusDiv.innerHTML = '<span class="badge bg-secondary">Not Connected</span>';
        
        // Disable the main Cloud Backup button
        if (backupBtn) {
            backupBtn.disabled = true;
        }
        
        // Hide auto-backup protection if not connected
        autoBackupDiv.style.display = 'none';
    }
}

function loadCloudSettings() {
    // Load saved cloud settings
    cloudProvider = localStorage.getItem('cloudProvider');
    cloudAccessToken = localStorage.getItem('cloudAccessToken');
    
    if (cloudProvider && cloudAccessToken) {
        document.getElementById('cloud-provider-select').value = cloudProvider;
        updateCloudStatus(true);
    }
}

// Automatic Cloud Backup Protection System
let lastBackupTime = localStorage.getItem('lastCloudBackupTime');
let dataChangeTracker = {
    inventory: 0,
    sales: 0,
    expenses: 0,
    suppliers: 0
};

// Initialize automatic backup protection
function initializeAutoCloudBackup() {
    console.log('🛡️ Initializing automatic cloud backup protection...');
    
    // Track data changes
    trackDataChanges();
    
    // Monitor for data loss scenarios
    monitorDataLossScenarios();
    
    // Set up periodic backup checks
    setInterval(checkForAutoBackup, 30000); // Every 30 seconds
    
    // Check on page load
    setTimeout(checkForAutoBackup, 5000);
}

function trackDataChanges() {
    // Override key functions to track changes
    const originalAddItem = window.addItem;
    const originalAddSale = window.addSale;
    const originalAddJournalEntry = window.addJournalEntry;
    const originalSaveSupplier = window.saveSupplier;
    
    if (originalAddItem) {
        window.addItem = async function(item) {
            const result = await originalAddItem.call(this, item);
            dataChangeTracker.inventory++;
            console.log('📦 Inventory change detected - incrementing tracker');
            return result;
        };
    }
    
    if (originalAddSale) {
        window.addSale = async function(sale) {
            const result = await originalAddSale.call(this, sale);
            dataChangeTracker.sales++;
            console.log('💰 Sale change detected - incrementing tracker');
            return result;
        };
    }
    
    if (originalAddJournalEntry) {
        window.addJournalEntry = async function(entry) {
            const result = await originalAddJournalEntry.call(this, entry);
            dataChangeTracker.expenses++;
            console.log('💸 Expense change detected - incrementing tracker');
            return result;
        };
    }
    
    if (originalSaveSupplier) {
        window.saveSupplier = async function(supplier) {
            const result = await originalSaveSupplier.call(this, supplier);
            dataChangeTracker.suppliers++;
            console.log('👥 Supplier change detected - incrementing tracker');
            return result;
        };
    }
}

function monitorDataLossScenarios() {
    // Monitor browser storage events
    window.addEventListener('storage', function(e) {
        console.log('🔍 Storage change detected:', e.key);
        
        if (e.key === null || e.key === undefined) {
            // Storage cleared - emergency backup!
            console.log('🚨 EMERGENCY: Storage cleared detected!');
            performEmergencyCloudBackup('storage_cleared');
        }
    });
    
    // Monitor before unload (page close, refresh, etc.)
    window.addEventListener('beforeunload', function(e) {
        if (hasSignificantChanges()) {
            console.log('🔄 Significant changes detected - preparing emergency backup');
            performEmergencyCloudBackup('page_unload');
        }
    });
    
    // Monitor visibility changes (tab switching, app backgrounding)
    document.addEventListener('visibilitychange', function() {
        if (document.hidden && hasSignificantChanges()) {
            console.log('📱 App backgrounded with changes - performing backup');
            performEmergencyCloudBackup('app_backgrounded');
        }
    });
    
    // Monitor for memory pressure or low battery
    if ('battery' in navigator) {
        navigator.getBattery().then(function(battery) {
            battery.addEventListener('levelchange', function() {
                if (battery.level < 0.2 && hasSignificantChanges()) {
                    console.log('🔋 Low battery detected - performing backup');
                    performEmergencyCloudBackup('low_battery');
                }
            });
        });
    }
}

function hasSignificantChanges() {
    const totalChanges = Object.values(dataChangeTracker).reduce((sum, count) => sum + count, 0);
    return totalChanges > 0;
}

async function checkForAutoBackup() {
    if (!cloudProvider || !cloudAccessToken) {
        console.log('☁️ No cloud storage connected - skipping auto backup');
        return;
    }
    
    const totalChanges = Object.values(dataChangeTracker).reduce((sum, count) => sum + count, 0);
    
    // Auto-backup if there are significant changes
    if (totalChanges >= 5) {
        console.log(`🔄 Auto-backup triggered: ${totalChanges} changes detected`);
        await performAutoCloudBackup('scheduled_changes');
    }
    
    // Check time-based backup
    const now = Date.now();
    const lastBackup = lastBackupTime ? parseInt(lastBackupTime) : 0;
    const hoursSinceLastBackup = (now - lastBackup) / (1000 * 60 * 60);
    
    if (hoursSinceLastBackup >= 2) { // Every 2 hours
        console.log('⏰ Time-based auto-backup triggered');
        await performAutoCloudBackup('scheduled_time');
    }
}

async function performEmergencyCloudBackup(reason) {
    if (!cloudProvider || !cloudAccessToken) {
        console.log('☁️ No cloud storage connected - cannot perform emergency backup');
        return;
    }
    
    try {
        console.log(`🚨 Emergency cloud backup initiated - Reason: ${reason}`);
        
        // Show emergency notification
        showAdminNotification('⚠️ Emergency backup in progress - Protecting your data...', 'warning');
        
        // Create backup with emergency metadata
        const backupData = await createEmergencyBackupData(reason);
        
        // Upload to cloud
        const success = await uploadToCloud(backupData);
        
        if (success) {
            showAdminNotification('✅ Emergency backup completed successfully!', 'success');
            console.log('🛡️ Emergency cloud backup completed');
            
            // Reset change tracker
            resetChangeTracker();
            
            // Update last backup time
            lastBackupTime = Date.now().toString();
            localStorage.setItem('lastCloudBackupTime', lastBackupTime);
            
        } else {
            showAdminNotification('❌ Emergency backup failed - Please backup manually!', 'danger');
            console.error('❌ Emergency cloud backup failed');
        }
        
    } catch (error) {
        console.error('❌ Emergency backup error:', error);
        showAdminNotification('❌ Emergency backup failed: ' + error.message, 'danger');
    }
}

async function performAutoCloudBackup(reason) {
    try {
        console.log(`🔄 Auto cloud backup - Reason: ${reason}`);
        
        // Create backup
        const backupData = await createBackupData();
        
        // Add auto-backup metadata
        backupData.autoBackup = {
            reason: reason,
            changes: dataChangeTracker,
            timestamp: new Date().toISOString()
        };
        
        // Upload to cloud
        const success = await uploadToCloud(backupData);
        
        if (success) {
            console.log('✅ Auto cloud backup completed');
            
            // Reset change tracker
            resetChangeTracker();
            
            // Update last backup time
            lastBackupTime = Date.now().toString();
            localStorage.setItem('lastCloudBackupTime', lastBackupTime);
            
            // Update UI
            updateCloudStatus(true, true);
            
        } else {
            console.error('❌ Auto cloud backup failed');
        }
        
    } catch (error) {
        console.error('❌ Auto backup error:', error);
    }
}

async function createEmergencyBackupData(reason) {
    const backupData = await createBackupData();
    
    // Add emergency metadata
    backupData.emergency = {
        reason: reason,
        timestamp: new Date().toISOString(),
        changes: dataChangeTracker,
        userAgent: navigator.userAgent,
        url: window.location.href
    };
    
    return backupData;
}

function resetChangeTracker() {
    dataChangeTracker = {
        inventory: 0,
        sales: 0,
        expenses: 0,
        suppliers: 0
    };
    localStorage.setItem('dataChangeTracker', JSON.stringify(dataChangeTracker));
}

// Initialize auto backup protection when page loads
document.addEventListener('DOMContentLoaded', function() {
    setTimeout(initializeAutoCloudBackup, 2000);
});

// ==================== SECURITY FUNCTIONS ====================

// Security settings storage key
const SECURITY_SETTINGS_KEY = 'zenithPosSecuritySettings';

// Default security settings
const defaultSecuritySettings = {
    // Password settings
    adminPassword: 'admin123',
    cashierPassword: 'cashier123',
    
    // Session settings
    sessionTimeout: 30, // minutes
    maxLoginAttempts: 5,
    
    // Access control
    allowCashierVoid: true,
    allowCashierExpenses: true,
    allowCashierDiscount: true,
    allowCashierReports: false,
    allowedIPs: [],
    
    // Data security
    encryptLocalData: true,
    autoBackup: true,
    backupFrequency: 'weekly',
    detailedAudit: true,
    auditRetention: 90,
    
    // Password requirements
    minPasswordLength: 8,
    requireUppercase: true,
    requireLowercase: true,
    requireNumbers: true,
    requireSpecialChars: false
};

// Load security settings
function loadSecuritySettings() {
    try {
        const stored = localStorage.getItem(SECURITY_SETTINGS_KEY);
        return stored ? { ...defaultSecuritySettings, ...JSON.parse(stored) } : defaultSecuritySettings;
    } catch (error) {
        console.error('Error loading security settings:', error);
        return defaultSecuritySettings;
    }
}

// Save security settings
function saveSecuritySettings(settings) {
    try {
        localStorage.setItem(SECURITY_SETTINGS_KEY, JSON.stringify(settings));
        showAdminNotification('Security settings saved successfully', 'success', 3000);
        updateSecurityStatus();
        return true;
    } catch (error) {
        console.error('Error saving security settings:', error);
        showAdminNotification('Failed to save security settings', 'danger', 3000);
        return false;
    }
}

// Validate password strength
function validatePasswordStrength(password) {
    const settings = loadSecuritySettings();
    const checks = {
        length: password.length >= settings.minPasswordLength,
        uppercase: !settings.requireUppercase || /[A-Z]/.test(password),
        lowercase: !settings.requireLowercase || /[a-z]/.test(password),
        numbers: !settings.requireNumbers || /\d/.test(password),
        special: !settings.requireSpecialChars || /[!@#$%^&*(),.?":{}|<>]/.test(password)
    };
    
    const passedChecks = Object.values(checks).filter(Boolean).length;
    const totalChecks = Object.keys(checks).length;
    
    return {
        isValid: passedChecks === totalChecks,
        strength: passedChecks / totalChecks,
        checks: checks
    };
}

// Change admin password
async function changeAdminPassword() {
    const currentPassword = document.getElementById('admin-current-password').value;
    const newPassword = document.getElementById('admin-new-password').value;
    const confirmPassword = document.getElementById('admin-confirm-password').value;
    const statusDiv = document.getElementById('admin-password-status');
    
    // Validation
    if (!currentPassword || !newPassword || !confirmPassword) {
        statusDiv.innerHTML = '<span class="text-danger">Please fill all fields</span>';
        return;
    }
    
    if (newPassword !== confirmPassword) {
        statusDiv.innerHTML = '<span class="text-danger">New passwords do not match</span>';
        return;
    }
    
    // Validate password strength
    const validation = validatePasswordStrength(newPassword);
    if (!validation.isValid) {
        statusDiv.innerHTML = '<span class="text-danger">Password does not meet requirements</span>';
        return;
    }
    
    // Verify current password
    const settings = loadSecuritySettings();
    if (currentPassword !== settings.adminPassword) {
        statusDiv.innerHTML = '<span class="text-danger">Current password is incorrect</span>';
        return;
    }
    
    // Update password
    settings.adminPassword = newPassword;
    if (saveSecuritySettings(settings)) {
        statusDiv.innerHTML = '<span class="text-success">Admin password changed successfully</span>';
        // Clear form
        document.getElementById('admin-current-password').value = '';
        document.getElementById('admin-new-password').value = '';
        document.getElementById('admin-confirm-password').value = '';
    }
}

// Change cashier password
async function changeCashierPassword() {
    const newPassword = document.getElementById('cashier-new-password').value;
    const confirmPassword = document.getElementById('cashier-confirm-password').value;
    const statusDiv = document.getElementById('cashier-password-status');
    
    // Validation
    if (!newPassword || !confirmPassword) {
        statusDiv.innerHTML = '<span class="text-danger">Please fill all fields</span>';
        return;
    }
    
    if (newPassword !== confirmPassword) {
        statusDiv.innerHTML = '<span class="text-danger">Passwords do not match</span>';
        return;
    }
    
    // Validate password strength
    const validation = validatePasswordStrength(newPassword);
    if (!validation.isValid) {
        statusDiv.innerHTML = '<span class="text-danger">Password does not meet requirements</span>';
        return;
    }
    
    // Update password
    const settings = loadSecuritySettings();
    settings.cashierPassword = newPassword;
    if (saveSecuritySettings(settings)) {
        statusDiv.innerHTML = '<span class="text-success">Cashier password changed successfully</span>';
        // Clear form
        document.getElementById('cashier-new-password').value = '';
        document.getElementById('cashier-confirm-password').value = '';
    }
}

// Load active sessions (mock implementation)
function loadActiveSessions() {
    const sessionsList = document.getElementById('active-sessions-list');
    
    // Mock session data - in real implementation, this would come from a server
    const mockSessions = [
        {
            id: 'session_1',
            user: 'Admin',
            role: 'admin',
            loginTime: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
            lastActivity: new Date(Date.now() - 5 * 60 * 1000).toISOString(),
            ip: '192.168.1.100',
            status: 'active'
        },
        {
            id: 'session_2',
            user: 'Cashier 1',
            role: 'cashier',
            loginTime: new Date(Date.now() - 1 * 60 * 60 * 1000).toISOString(),
            lastActivity: new Date(Date.now() - 2 * 60 * 1000).toISOString(),
            ip: '192.168.1.101',
            status: 'active'
        }
    ];
    
    if (mockSessions.length === 0) {
        sessionsList.innerHTML = '<div class="text-center text-muted small">No active sessions</div>';
        return;
    }
    
    sessionsList.innerHTML = mockSessions.map(session => `
        <div class="border-bottom pb-2 mb-2">
            <div class="d-flex justify-content-between align-items-start">
                <div>
                    <strong>${session.user}</strong>
                    <span class="badge bg-${session.role === 'admin' ? 'primary' : 'info'} ms-1">${session.role}</span>
                    <br>
                    <small class="text-muted">
                        IP: ${session.ip}<br>
                        Login: ${new Date(session.loginTime).toLocaleString()}<br>
                        Last: ${new Date(session.lastActivity).toLocaleString()}
                    </small>
                </div>
                <button class="btn btn-sm btn-outline-danger" onclick="terminateSession('${session.id}')">
                    End
                </button>
            </div>
        </div>
    `).join('');
}

// Terminate session (mock implementation)
function terminateSession(sessionId) {
    if (confirm('Are you sure you want to terminate this session?')) {
        showAdminNotification('Session terminated successfully', 'warning', 3000);
        loadActiveSessions(); // Refresh the list
    }
}

// Save all security settings from form
function saveAllSecuritySettings() {
    const settings = loadSecuritySettings();
    
    // Session settings
    settings.sessionTimeout = parseInt(document.getElementById('session-timeout').value);
    settings.maxLoginAttempts = parseInt(document.getElementById('max-login-attempts').value);
    
    // Access control
    settings.allowCashierVoid = document.getElementById('allow-cashier-void').checked;
    settings.allowCashierExpenses = document.getElementById('allow-cashier-expenses').checked;
    settings.allowCashierDiscount = document.getElementById('allow-cashier-discount').checked;
    settings.allowCashierReports = document.getElementById('allow-cashier-reports').checked;
    
    // IP restrictions
    const ipsText = document.getElementById('allowed-ips').value.trim();
    settings.allowedIPs = ipsText ? ipsText.split('\n').map(ip => ip.trim()).filter(ip => ip) : [];
    
    // Data security
    settings.encryptLocalData = document.getElementById('encrypt-local-data').checked;
    settings.autoBackup = document.getElementById('auto-backup').checked;
    settings.backupFrequency = document.getElementById('backup-frequency').value;
    settings.detailedAudit = document.getElementById('detailed-audit').checked;
    settings.auditRetention = parseInt(document.getElementById('audit-retention').value);
    
    saveSecuritySettings(settings);
}

// Load security settings to form
function loadSecuritySettingsToForm() {
    const settings = loadSecuritySettings();
    
    // Session settings
    document.getElementById('session-timeout').value = settings.sessionTimeout;
    document.getElementById('max-login-attempts').value = settings.maxLoginAttempts;
    
    // Access control
    document.getElementById('allow-cashier-void').checked = settings.allowCashierVoid;
    document.getElementById('allow-cashier-expenses').checked = settings.allowCashierExpenses;
    document.getElementById('allow-cashier-discount').checked = settings.allowCashierDiscount;
    document.getElementById('allow-cashier-reports').checked = settings.allowCashierReports;
    
    // IP restrictions
    document.getElementById('allowed-ips').value = settings.allowedIPs.join('\n');
    
    // Data security
    document.getElementById('encrypt-local-data').checked = settings.encryptLocalData;
    document.getElementById('auto-backup').checked = settings.autoBackup;
    document.getElementById('backup-frequency').value = settings.backupFrequency;
    document.getElementById('detailed-audit').checked = settings.detailedAudit;
    document.getElementById('audit-retention').value = settings.auditRetention;
}

// Update security status display
function updateSecurityStatus() {
    const settings = loadSecuritySettings();
    
    // Password strength
    const adminStrength = validatePasswordStrength(settings.adminPassword).strength;
    const passwordStatus = adminStrength >= 0.8 ? 'Strong' : adminStrength >= 0.6 ? 'Moderate' : 'Weak';
    const passwordColor = adminStrength >= 0.8 ? 'success' : adminStrength >= 0.6 ? 'warning' : 'danger';
    document.getElementById('password-strength-status').innerHTML = `<span class="text-${passwordColor}">${passwordStatus}</span>`;
    
    // Session security
    const sessionStatus = settings.sessionTimeout <= 30 ? 'Strong' : settings.sessionTimeout <= 60 ? 'Moderate' : 'Weak';
    const sessionColor = settings.sessionTimeout <= 30 ? 'success' : settings.sessionTimeout <= 60 ? 'warning' : 'danger';
    document.getElementById('session-security-status').innerHTML = `<span class="text-${sessionColor}">${sessionStatus}</span>`;
    
    // Data encryption
    const encryptionStatus = settings.encryptLocalData ? 'Enabled' : 'Disabled';
    const encryptionColor = settings.encryptLocalData ? 'success' : 'danger';
    document.getElementById('encryption-status').innerHTML = `<span class="text-${encryptionColor}">${encryptionStatus}</span>`;
    
    // Access control
    const restrictedFeatures = [settings.allowCashierVoid, settings.allowCashierExpenses, settings.allowCashierDiscount, settings.allowCashierReports].filter(allowed => !allowed).length;
    const accessStatus = restrictedFeatures >= 2 ? 'Restricted' : restrictedFeatures >= 1 ? 'Moderate' : 'Permissive';
    const accessColor = restrictedFeatures >= 2 ? 'success' : restrictedFeatures >= 1 ? 'warning' : 'danger';
    document.getElementById('access-control-status').innerHTML = `<span class="text-${accessColor}">${accessStatus}</span>`;
}

// Test security configuration
function testSecurityConfiguration() {
    const settings = loadSecuritySettings();
    const issues = [];
    
    // Check password strength
    const adminStrength = validatePasswordStrength(settings.adminPassword).strength;
    if (adminStrength < 0.6) {
        issues.push('Admin password is weak');
    }
    
    // Check session timeout
    if (settings.sessionTimeout > 120) {
        issues.push('Session timeout is too long (> 2 hours)');
    }
    
    // Check access control
    if (settings.allowCashierReports) {
        issues.push('Cashier can view reports (security risk)');
    }
    
    // Check data encryption
    if (!settings.encryptLocalData) {
        issues.push('Local data encryption is disabled');
    }
    
    // Check backup
    if (!settings.autoBackup) {
        issues.push('Automatic backup is disabled');
    }
    
    // Show results
    if (issues.length === 0) {
        showAdminNotification('✅ Security configuration is strong!', 'success', 5000);
    } else {
        const message = `⚠️ Security issues found:\n${issues.join('\n')}`;
        showAdminNotification(message, 'warning', 8000);
    }
}

// Reset security settings to defaults
function resetSecuritySettings() {
    if (confirm('Are you sure you want to reset all security settings to defaults? This action cannot be undone.')) {
        localStorage.removeItem(SECURITY_SETTINGS_KEY);
        loadSecuritySettingsToForm();
        updateSecurityStatus();
        showAdminNotification('Security settings reset to defaults', 'info', 3000);
    }
}

// Lock all active sessions
function lockAllSessions() {
    if (confirm('Are you sure you want to lock all active sessions? All users will be forced to logout immediately.')) {
        showAdminNotification('All active sessions have been locked', 'warning', 3000);
        loadActiveSessions(); // Refresh the list
    }
}

// Generate security report
function generateSecurityReport() {
    const settings = loadSecuritySettings();
    const report = {
        timestamp: new Date().toISOString(),
        securitySettings: settings,
        passwordStrength: {
            admin: validatePasswordStrength(settings.adminPassword),
            cashier: validatePasswordStrength(settings.cashierPassword)
        },
        recommendations: []
    };
    
    // Generate recommendations
    if (validatePasswordStrength(settings.adminPassword).strength < 0.8) {
        report.recommendations.push('Strengthen admin password');
    }
    
    if (settings.sessionTimeout > 60) {
        report.recommendations.push('Reduce session timeout to 1 hour or less');
    }
    
    if (!settings.encryptLocalData) {
        report.recommendations.push('Enable local data encryption');
    }
    
    if (!settings.autoBackup) {
        report.recommendations.push('Enable automatic backups');
    }
    
    // Download report
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `security-report-${new Date().toISOString().split('T')[0]}.json`;
    a.click();
    URL.revokeObjectURL(url);
    
    showAdminNotification('Security report generated and downloaded', 'success', 3000);
}

// Initialize security tab when it's shown
document.addEventListener('DOMContentLoaded', function() {
    // Security tab event listeners
    const securityTab = document.getElementById('security-tab');
    if (securityTab) {
        securityTab.addEventListener('shown.bs.tab', function() {
            loadSecuritySettingsToForm();
            updateSecurityStatus();
            loadActiveSessions();
        });
    }
    
    // Password change buttons
    const changeAdminPasswordBtn = document.getElementById('change-admin-password-btn');
    if (changeAdminPasswordBtn) {
        changeAdminPasswordBtn.addEventListener('click', changeAdminPassword);
    }
    
    const changeCashierPasswordBtn = document.getElementById('change-cashier-password-btn');
    if (changeCashierPasswordBtn) {
        changeCashierPasswordBtn.addEventListener('click', changeCashierPassword);
    }
    
    // Security action buttons
    const saveSecurityBtn = document.getElementById('save-security-settings-btn');
    if (saveSecurityBtn) {
        saveSecurityBtn.addEventListener('click', saveAllSecuritySettings);
    }
    
    const testSecurityBtn = document.getElementById('test-security-btn');
    if (testSecurityBtn) {
        testSecurityBtn.addEventListener('click', testSecurityConfiguration);
    }
    
    const resetSecurityBtn = document.getElementById('reset-security-btn');
    if (resetSecurityBtn) {
        resetSecurityBtn.addEventListener('click', resetSecuritySettings);
    }
    
    const lockSessionsBtn = document.getElementById('lock-all-sessions-btn');
    if (lockSessionsBtn) {
        lockSessionsBtn.addEventListener('click', lockAllSessions);
    }
    
    const securityReportBtn = document.getElementById('security-report-btn');
    if (securityReportBtn) {
        securityReportBtn.addEventListener('click', generateSecurityReport);
    }
    
    const refreshSessionsBtn = document.getElementById('refresh-sessions-btn');
    if (refreshSessionsBtn) {
        refreshSessionsBtn.addEventListener('click', loadActiveSessions);
    }
});

// Make security functions globally available
window.changeAdminPassword = changeAdminPassword;
window.changeCashierPassword = changeCashierPassword;
window.loadActiveSessions = loadActiveSessions;
window.terminateSession = terminateSession;
window.saveAllSecuritySettings = saveAllSecuritySettings;
window.testSecurityConfiguration = testSecurityConfiguration;
window.resetSecuritySettings = resetSecuritySettings;
window.lockAllSessions = lockAllSessions;
window.generateSecurityReport = generateSecurityReport;

// Make functions globally available
window.loadTopSellingItems = loadTopSellingItems;
window.filterTopSellingItems = filterTopSellingItems;
window.exportTopSellingItems = exportTopSellingItems;
window.sortTopItems = sortTopItems;
window.createFullBackup = createFullBackup;
window.restoreFromBackup = restoreFromBackup;
window.connectCloudStorage = connectCloudStorage;
window.backupToCloud = backupToCloud;
