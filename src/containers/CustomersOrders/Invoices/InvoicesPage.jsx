import React, { useEffect, useState, useMemo, useRef } from 'react'
import { connect, useDispatch } from 'react-redux'
import { fetchInvoices, fetchInvoicesReturn, fetchAllInvoices, fetchAllInvoicesReturn, fetchInvoicesSummary, fetchInvoicesSummaryReturn, fetchOrderNotifications, deleteNotification, clearNotifications, fetchUsedMaterials, addUsedMaterial, fetchUsedMaterialsHistory, fetchUsedMaterialsHistoryAction, fetchAllUsedMaterialsHistoryAction, archiveAllDataMonthly, updateUsedMaterialLocal, fetchRemainingMaterialsStart, setRemainingMaterialsStart } from '../../../redux/actions/invoices'; // шлях до ваших екшенів інвойсів

import { updateProductShortName } from '../../../redux/actions/products';

import classes from './InvoicesPage.module.css';
import firebase from 'firebase';

// =========================================================================
// Коментар: НОВИЙ КОМПОНЕНТ: CrewInventoryReport (Звіт залишків екіпажу)
// =========================================================================
const CrewInventoryReport = ({
	mainWorkerId,
	partnerWorkerId,
	stock,
	dynamicProductIds,
	customers,
	invoices,
	invoicesReturn = [],
	invoicesSummaryReturn,
	invoicesSummary,
	usedMaterials,
	isVisible,
	onToggle,
	isAdminFullAccess,
	isAdminInvoices,
	isAdminUsedMaterials,
	isArchiveMode,
	remainingMaterialsStart,
	partnerRemainingStart,
	partnerRealRemaining = {},
	fetchRemainingMaterialsStart,
	remainingMaterials,
	onUpdateRemainingStart,
	archiveStatus
}) => {
	const [combinedData, setCombinedData] = useState({
		invoices: {},
		invoicesReturn: {},
		used: {}
	});
	const [realRemaining, setRealRemaining] = useState({});
	const [hasArchiveInDB, setHasArchiveInDB] = useState(false);
	const [loading, setLoading] = useState(false);
	const [editingRow, setEditingRow] = useState(null);

	// 2. ЗАЙВІ useState ВИДАЛЕНО

	const fetchArchiveData = async (workerId) => {
		const db = firebase.database();
		const arcSnap = await db.ref('archive').orderByKey().limitToLast(1).once('value');
		if (arcSnap.exists()) {
			const months = arcSnap.val();
			const monthKey = Object.keys(months)[0];
			const times = months[monthKey];
			const lastTimeKey = Object.keys(times).sort().reverse()[0];
			const data = times[lastTimeKey]?.remainingMaterialsHistory?.[workerId];

			if (data) {
				setHasArchiveInDB(true);
				return data;
			}
		}
		setHasArchiveInDB(false);
		return {};
	};

	const reportRows = useMemo(() => {
		return (dynamicProductIds || []).map(pid => {
			const product = stock?.find(s => String(s.id) === String(pid));

			const rawImage =
				product?.image ||
				product?.img ||
				product?.imageUrl ||
				product?.photo ||
				(Array.isArray(product?.images) ? product.images[0] : '') ||
				'';

			const imageUrl =
				rawImage && !rawImage.startsWith('http') && !rawImage.startsWith('/')
					? `/${rawImage}`
					: rawImage;

			const prev = Number(remainingMaterialsStart?.[pid] ?? partnerRemainingStart?.[pid] ?? 0);

			const summaryItem = Array.isArray(invoicesSummary)
				? invoicesSummary.find(s => String(s.productId) === String(pid))
				: null;

			const taken = isArchiveMode
				? Number(summaryItem?.totalQuantity || 0)
				: Number(combinedData.invoices?.[pid] || 0);

			const summaryReturnItem = Array.isArray(invoicesSummaryReturn)
				? invoicesSummaryReturn.find(s => String(s.productId) === String(pid))
				: null;

			const back = isArchiveMode
				? Number(summaryReturnItem?.totalQuantity || 0)
				: Number(combinedData.invoicesReturn?.[pid] || 0);

			const spent = isArchiveMode
				? Number(usedMaterials?.[pid] || 0)
				: Number(combinedData.used?.[pid] || 0);

			const fact = isArchiveMode
				? Number(remainingMaterials?.[pid] || 0)
				: Number(realRemaining?.[pid] ?? partnerRealRemaining?.[pid] ?? 0);

			const calc = prev + taken - back - spent;
			const diff = calc - fact;

			return {
				pid,
				name: product?.name || `ID ${pid}`,
				imageUrl,
				prev, taken, back, spent, calc, fact, diff,
				isEmpty: prev === 0 && taken === 0 && back === 0 && spent === 0 && fact === 0
			};
		})
		// }).filter(row => !row.isEmpty);

	}, [
		dynamicProductIds, isArchiveMode, stock, remainingMaterialsStart,
		combinedData, invoicesSummary, invoicesSummaryReturn, invoicesReturn,
		usedMaterials, realRemaining, remainingMaterials, partnerRemainingStart, partnerRealRemaining
	]);

	useEffect(() => {
		// Якщо ми не в архіві і є ID майстра — вантажимо старти
		if (mainWorkerId && !isArchiveMode) {
			console.log("🚀 CrewInventoryReport: Викликаю завантаження стартів для ID:", mainWorkerId);

			if (typeof fetchRemainingMaterialsStart === 'function') {
				fetchRemainingMaterialsStart(mainWorkerId);
			} else {
				console.error("❌ fetchRemainingMaterialsStart не передано в пропси CrewInventoryReport");
			}
		}
	}, [mainWorkerId, isArchiveMode, fetchRemainingMaterialsStart]);

	useEffect(() => {
		// 1. Якщо це архів — вимикаємо завантаження і виходимо. 
		// Дані для архіву мають прийти зверху через пропси.
		if (isArchiveMode) {
			setLoading(false);
			return;
		}

		// 2. Якщо не архів, але немає ID майстра — теж виходимо
		if (!mainWorkerId) return;

		// 3. Тільки якщо ми ТУТ — починаємо реальне завантаження поточних даних
		const db = firebase.database();
		const ids = [mainWorkerId, partnerWorkerId].filter(id => !!id);
		setLoading(true);

		const workerData = {};

		const syncState = () => {
			const finalInvoices = {};
			const finalUsed = {};
			const finalReturns = {};

			Object.values(workerData).forEach(data => {
				Object.entries(data.invoices || {}).forEach(([pid, qty]) => {
					finalInvoices[pid] = (finalInvoices[pid] || 0) + qty;
				});
				Object.entries(data.used || {}).forEach(([pid, qty]) => {
					finalUsed[pid] = (finalUsed[pid] || 0) + qty;
				});
				Object.entries(data.returns || {}).forEach(([pid, qty]) => {
					finalReturns[pid] = (finalReturns[pid] || 0) + qty;
				});
			});

			setCombinedData({
				invoices: finalInvoices,
				used: finalUsed,
				invoicesReturn: finalReturns
			});
		};

		const listeners = [];

		const initialLoads = ids.flatMap(id => [
			db.ref(`invoicesSummary/${id}`).once('value'),
			db.ref(`usedMaterials/${id}`).once('value'),
			db.ref(`invoicesReturn/${id}`).once('value')
		]);

		Promise.all(initialLoads).finally(() => setLoading(false));

		ids.forEach(id => {
			workerData[id] = { invoices: {}, used: {}, returns: {} };

			const invRef = db.ref(`invoicesSummary/${id}`);
			invRef.on('value', (snap) => {
				const data = snap.val() || {};
				const temp = {};
				Object.values(data).forEach(item => {
					temp[item.productId] = (temp[item.productId] || 0) + Number(item.totalQuantity || 0);
				});
				workerData[id].invoices = temp;
				syncState();
			});
			listeners.push(invRef);

			const usedRef = db.ref(`usedMaterials/${id}`);
			usedRef.on('value', (snap) => {
				const data = snap.val() || {};
				const temp = {};
				Object.entries(data).forEach(([pid, qty]) => {
					temp[pid] = Number(qty || 0);
				});
				workerData[id].used = temp;
				syncState();
			});
			listeners.push(usedRef);

			const returnRef = db.ref(`invoicesReturn/${id}`);
			returnRef.on('value', (snap) => {
				const data = snap.val() || {};
				const temp = {};
				Object.values(data).forEach(order => {
					if (order.items) {
						order.items.forEach(item => {
							if (item.productId) {
								temp[item.productId] = (temp[item.productId] || 0) + Number(item.quantity || 0);
							}
						});
					}
				});
				workerData[id].returns = temp;
				syncState();
			});
			listeners.push(returnRef);
		});

		const remRef = db.ref(`remainingMaterials/${mainWorkerId}`);
		remRef.on('value', (snapshot) => {
			setRealRemaining(snapshot.val() || {});
		});
		listeners.push(remRef);

		// 3. СЛУХАЧ СТАРТІВ ВИДАЛЕНО (тепер за це відповідає Redux)

		return () => {
			listeners.forEach(ref => ref.off('value'));
		};
	}, [mainWorkerId, partnerWorkerId, isArchiveMode]);

	// 4. Оновлення через пропс батька
	const handleRemainingMaterialsStartInputChange = (pid, value) => {
		const newValue = value === '' ? 0 : Number(value);
		if (onUpdateRemainingStart) {
			onUpdateRemainingStart(pid, newValue);
		}
	};

	// 1. Збереження одного рядка в Firebase
	const saveRowToRemainingMaterialsStart = async (productId, name, currentValue) => {
		// Додаємо перевірку на архів, щоб випадково не змінити історію
		if (!mainWorkerId || isArchiveMode) {
			alert("Неможливо зберегти: ви в режимі архіву або не вибрано майстра");
			return;
		}

		const val = Number(currentValue);
		const db = firebase.database();

		try {
			// Записуємо в БД
			await db.ref(`remainingMaterialsStart/${mainWorkerId}/${productId}`).set(val);

			// Закриваємо режим редагування рядка (цей стейт у вас лишився)
			setEditingRow(null);

			// Порада: setLocalRemainingMaterialsStartRows видалено, 
			// бо Redux-слухач сам оновить дані в пропсах автоматично.

			alert(`Значення для "${name}" збережено.`);
		} catch (err) {
			console.error(err);
			alert("Помилка при збереженні в базу.");
		}
	};

	// 2. Синхронізація розрахункових залишків із фактичними
	const handleSync = async () => {
		if (isArchiveMode) {
			alert("Синхронізація недоступна в режимі архіву");
			return;
		}

		const updates = {};
		// Використовуємо дані з нашого useMemo (reportRows)
		reportRows.forEach(row => {
			updates[`/remainingMaterials/${mainWorkerId}/${row.pid}`] = row.calc;
		});

		if (Object.keys(updates).length === 0) {
			alert("Немає даних для синхронізації");
			return;
		}

		try {
			await firebase.database().ref().update(updates);
			alert("✅ Фактичні залишки оновлено на основі звіту!");
		} catch (e) {
			alert("Помилка синхронізації: " + e.message);
		}
	};

	const handleSyncRow = async (pid) => {
		const row = reportRows.find(r => r.pid === pid);
		if (!row) return;

		try {
			await firebase.database().ref(`remainingMaterials/${mainWorkerId}/${pid}`).set(row.calc);
			alert(`✅ Товар ${row.name} синхронізовано!`);
		} catch (e) {
			alert("Помилка: " + e.message);
		}
	};

	//Функції для "Звіт екіпажу" (combinedData)

	const handlePrintCombinedData = (reportRows, crewNames) => {
		const currentDate = new Date().toLocaleString('uk-UA');

		const tableRowsHtml = reportRows.map(row => {
			// Пропускаємо порожні рядки
			if (row.prev === 0 && row.taken === 0 && row.back === 0 && row.spent === 0 && row.calc === 0) return '';

			// ВИПРАВЛЕННЯ: Використовуємо row.id (або row.pid, перевірте як у вас в об'єкті)
			// Зазвичай у вашому масиві reportRows ідентифікатор матеріалу лежить у row.id
			const materialId = row.id;

			// Логіка відображення різниці
			const diffText = row.diff === 0 ? '✓' : (row.diff > 0 ? `-${row.diff}` : `+${Math.abs(row.diff)}`);
			const diffStyle = row.diff === 0 ? 'color: green;' : 'color: red; font-weight: bold;';

			return `
        <tr>
            <td>${row.name}</td>
            <td style="text-align: center;">${row.prev}</td>
            <td style="text-align: center; color: green;">${row.taken}</td>
            <td style="text-align: center; color: #28a745;">${row.back}</td>
            <td style="text-align: center; color: red;">${row.spent}</td>
            <td style="text-align: center; font-weight: bold; background: #f9f9f9;">${row.calc}</td>
            <td style="text-align: center;">${row.fact ?? partnerRealRemaining[materialId] ?? 0}</td>
            <td style="text-align: center; ${diffStyle}">${diffText}</td>
        </tr>`;
		}).join('');

		if (!tableRowsHtml.trim()) {
			alert("Звіт порожній");
			return;
		}

		const newWindow = window.open("", "_blank", "width=900,height=700");
		if (newWindow) {
			newWindow.document.write(`
            <html>
                <head>
                    <title>Звіт — ${crewNames}</title>
                    <style>
                        body { font-family: sans-serif; padding: 20px; color: #333; line-height: 1.4; }
                        .header { border-bottom: 2px solid #17a2b8; margin-bottom: 20px; padding-bottom: 10px; }
                        table { width: 100%; border-collapse: collapse; }
                        th, td { border: 1px solid #ccc; padding: 8px; font-size: 12px; }
                        th { background-color: #f1f4f9; }
                        .no-print { display: flex; justify-content: center; gap: 15px; margin-top: 30px; }
                        @media print { .no-print { display: none; } }
                    </style>
                </head>
                <body>
                    <div class="header">
                        <h2>📊 Звіт залишків екіпажу</h2>
                        <div><strong>👷 Екіпаж:</strong> ${crewNames}</div>
                        <div style="font-size: 12px;">Дата: ${currentDate}</div>
                    </div>
                    <table>
                        <thead>
                            <tr>
                                <th>Товар</th>
                                <th>Поч. зал.</th>
                                <th>Взято</th>
                                <th>Поверн.</th>
                                <th>Списано</th>
                                <th>Порах. зал.</th>
                                <th>Факт. зал.</th>
                                <th>Різниця</th>
                            </tr>
                        </thead>
                        <tbody>${tableRowsHtml}</tbody>
                    </table>
                    <div class="no-print">
                        <button style="background:#17a2b8;color:white;padding:10px 20px;border:none;border-radius:5px;cursor:pointer;" onclick="window.print()">🖨️ Друкувати</button>
                    </div>
                </body>
            </html>
        `);
			newWindow.document.close();
		}
	};

	const handleExportCombinedDataToCSV = (reportRows, fileName) => {
		const header = [
			"Товар",
			"Початковий залишок",
			"Взято (+)",
			"Повернено на склад (-)",
			"Списано (-)",
			"Розрахунковий залишок",
			"Фактичний залишок",
			"Різниця"
		].join(";");

		const rows = reportRows.map(row => {
			if (row.prev === 0 && row.taken === 0 && row.back === 0 && row.spent === 0 && row.calc === 0) return null;

			const fact = row.fact;
			const diffText = row.diff === 0 ? "OK" : (row.diff > 0 ? `-${row.diff}` : `+${Math.abs(row.diff)}`);
			const safeName = row.name ? row.name.replace(/"/g, '""') : `ID ${row.pid}`;

			return [
				`"${safeName}"`,
				row.prev,
				row.taken,
				row.back,
				row.spent,
				row.calc,
				fact,
				`"${diffText}"`
			].join(";");
		}).filter(row => row !== null);

		const csvContent = "\uFEFF" + [header, ...rows].join("\n");
		const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
		const link = document.createElement("a");
		const dateStr = new Date().toLocaleDateString('uk-UA').replace(/\//g, '.');

		link.setAttribute("href", URL.createObjectURL(blob));
		link.setAttribute("download", `Crew_Report_${fileName}_${dateStr}.csv`);
		link.click();
	};

	// Знаходимо імена для відображення в інтерфейсі
	const getWorkerName = (id) => {
		const worker = customers?.find(c => String(c.id) === String(id));
		return worker ? `${worker.name} (${id})` : (id ? `ID ${id}` : "");
	};

	const mainName = getWorkerName(mainWorkerId);
	const partnerName = getWorkerName(partnerWorkerId);
	const crewNames = partnerWorkerId ? `${mainName} / ${partnerName}` : mainName;

	if (loading) return <p>⏳ Завантаження...</p>;

	const canEdit = (isAdminFullAccess) && !isArchiveMode;

	return (
		<div className={classes.usedMaterialsSection} style={{ marginTop: '40px', borderTop: '5px solid #17a2b8', paddingTop: '20px' }}>
			<div className={classes.reportHeaderContainer}>
				<div className={classes.titleBlock}>
					<h3 className={classes.sectionTitle}>📊 Звіт екіпажу {archiveStatus}</h3>

					{/* Тепер crewNames визначено і помилки не буде */}
					<div className={classes.crewInfo}>
						<strong>👷 Екіпаж:</strong> {crewNames || "Не обрано"}
					</div>

				</div>
				<div className={classes.topActions}>

					{/* Синхронізувати */}
					{
						isAdminFullAccess && (
							<button
								disabled={isArchiveMode}
								onClick={() => {
									if (window.confirm("Ви впевнені, що хочете синхронізувати всі дані?")) {
										handleSync();
									}
								}}
								className={classes.actionBtn}
								style={{ background: '#17a2b8' }}
							>
								🔄 Синхронізувати
							</button>
						)
					}
				</div>
			</div>
			<div className={classes.headerActions} style={{ marginBottom: '15px' }}>
				<button
					className={classes.btnPrint}
					onClick={(e) => {
						e.stopPropagation();
						// Передаємо лише готові рядки та назву екіпажу
						handlePrintCombinedData(reportRows, crewNames);
					}}
				>
					🖨️ Показати звіт екіпажу {crewNames}
				</button>

				<button
					className={classes.btnExport}
					onClick={(e) => {
						e.stopPropagation();

						// Формуємо чисте ім'я для файлу
						const mainOnly = mainName.split(' (')[0] || "Report";
						const partnerOnly = partnerWorkerId ? partnerName.split(' (')[0] : null;
						const crewNamesForFile = partnerOnly ? `${mainOnly}_та_${partnerOnly}` : mainOnly;

						// Викликаємо експорт
						handleExportCombinedDataToCSV(reportRows, crewNamesForFile);
					}}
				>
					📥 Експорт Excel (CSV) Звіту екіпажу {crewNames}
				</button>
			</div>
			<button className={classes.btnToggle} onClick={onToggle}>
				<span style={{ display: 'flex', alignItems: 'center' }}>
					{isVisible ? (
						<>
							{/* Змінено тут: classes.arrowRed замість "arrowRed" */}
							<span className={classes.arrowRed}>▲</span>
							<span>Згорнути таблицю звіту екіпажу {crewNames}</span>
						</>
					) : (
						<>
							{/* Змінено тут: classes.arrowGreen замість "arrowGreen" */}
							<span className={classes.arrowGreen}>▼</span>
							<span>Розгорнути таблицю звіт екіпажу {crewNames}</span>
						</>
					)}
				</span>
			</button>

			{isVisible && (
				<table className={`${classes.table} ${classes.reportTable}`}>
					<thead>
						<tr style={{ fontSize: '11px', backgroundColor: '#f1f4f9' }}>
							<th>Товар</th>
							{/* ЗАМІНА: перевіряємо довжину ключів об'єкта з Redux */}
							<th>Залишок на початок місяця {(!remainingMaterialsStart || Object.keys(remainingMaterialsStart).length === 0) && "(Введіть дані)"}</th>
							<th>Взято</th>
							<th>Повернено</th>
							<th>Списано</th>
							<th>Порахований залишок</th>
							<th>Фактичний залишок</th>
							<th>Різниця</th>
						</tr>
					</thead>
					<tbody>
						{reportRows.map(row => {
							const pid = row.pid;
							const productUrl = `/product/${pid}`;

							{/* ЗАМІНА: isChanged нам тепер фактично не потрібен для логіки "збережено", 
           оскільки Redux оновлюється автоматично. Але якщо ви хочете підсвітку, 
           можна порівнювати з початковим значенням з Redux.
        */}
							const isChanged = true;

							return (
								<tr key={pid}>
									<td data-label="Товар" style={{ fontSize: '12px' }}>
										<div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
											{row.imageUrl && (
												<a
													href={productUrl}
													title={`Відкрити ${row.name}`}
													style={{ flexShrink: 0 }}
												>
													<img
														src={row.imageUrl}
														alt={row.name}
														loading="lazy"
														style={{
															width: '28px',
															height: '28px',
															objectFit: 'contain',
															borderRadius: '4px',
															border: '1px solid #dee2e6',
															backgroundColor: '#fff',
															padding: '1px',
															display: 'block'
														}}
														onError={(e) => {
															e.currentTarget.style.display = 'none';
														}}
													/>
												</a>
											)}
											<div style={{ minWidth: 0 }}>
												<a
													href={productUrl}
													style={{
														color: '#0b5ed7',
														textDecoration: 'underline',
														fontWeight: '500',
														wordBreak: 'break-word'
													}}
												>
													{row.name}
												</a>
												<div style={{ fontSize: '10px', color: '#999' }}>ID: {row.pid}</div>
											</div>
										</div>
									</td>

									<td data-label="Залишок на початок місяця" style={{ textAlign: 'center' }}>
										<div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
											{/* Коментар: Логіка: показуємо інпут, якщо: 
            1. Даних ще немає (undefined)
            2. АБО цей рядок зараз активно редагується
            3. І ПРИ ЦЬОМУ у користувача є права (canEdit) */}
											{canEdit && (!remainingMaterialsStart || remainingMaterialsStart[pid] === undefined || editingRow === pid) ? (
												<>
													<input
														type="number"
														// Коментар: Назви змінних та шлях до даних у Redux збережено
														value={remainingMaterialsStart?.[pid] ?? partnerRemainingStart?.[pid] ?? 0}
														onChange={(e) => handleRemainingMaterialsStartInputChange(pid, e.target.value)}
														readOnly={isArchiveMode}
														autoFocus={editingRow === pid}
														inputMode="decimal"
														onFocus={(e) => {
															if (isArchiveMode) return;
															setEditingRow(pid);
															if (Number(e.target.value) === 0) {
																handleRemainingMaterialsStartInputChange(pid, '');
															}
														}}
														onBlur={(e) => {
															// Коментар: Тайм-аут залишаємо, щоб встигнути клікнути на кнопку збереження
															setTimeout(() => {
																setEditingRow(null);
																if (remainingMaterialsStart[pid] === '') {
																	handleRemainingMaterialsStartInputChange(pid, 0);
																}
															}, 200);
														}}
														style={{
															width: '50px',
															border: editingRow === pid ? '1px solid #f39c12' : '1px solid #ddd',
															outline: 'none',
															background: 'white',
															textAlign: 'center',
															fontSize: 'inherit',
															padding: '2px',
															borderRadius: '4px'
														}}
													/>

													{/* Коментар: Кнопка дискетки з'являється тільки під час редагування зміненого рядка */}
													{(editingRow === pid && isChanged) && (
														<button
															disabled={isArchiveMode}
															onClick={() => {
																if (isArchiveMode) return;
																const currentVal = remainingMaterialsStart[pid] || 0;
																if (window.confirm(`Зберегти ${currentVal} для "${row.name}"?`)) {
																	saveRowToRemainingMaterialsStart(pid, row.name, currentVal);
																	setEditingRow(null);
																}
															}}
															style={{
																color: '#fff',
																border: 'none',
																borderRadius: '4px',
																padding: '4px 8px',
																marginLeft: '5px',
																backgroundColor: '#f39c12',
																cursor: 'pointer',
																lineHeight: '1'
															}}
														>
															💾
														</button>
													)}
												</>
											) : (
												// Коментар: Для звичайних користувачів або коли рядок не в режимі редагування
												<span
													onClick={() => canEdit && setEditingRow(pid)}
													style={{
														cursor: canEdit ? 'pointer' : 'default',
														display: 'inline-block',
														minWidth: '40px',
														padding: '2px',
														fontWeight: '600'
													}}
												>
													{remainingMaterialsStart?.[pid] ?? partnerRemainingStart?.[pid] ?? 0}
												</span>
											)}
										</div>
									</td>

									<td data-label="Взято" style={{ textAlign: 'center', color: 'green' }}>
										{row.taken}
									</td>

									<td data-label="Повернено" style={{ textAlign: 'center', color: '#28a745' }}>
										{row.back}
									</td>

									<td data-label="Списано" style={{ textAlign: 'center', color: 'red' }}>
										{row.spent}
									</td>

									<td data-label="Порахований залишок" style={{ textAlign: 'center', fontWeight: 'bold' }}>
										{row.calc}
									</td>

									<td data-label="Фактичний залишок" style={{ textAlign: 'center' }}>
										{/* Коментар: Використовуємо canEdit для розмежування доступу (Адмін бачить інпут, звичайний юзер - текст) */}
										{canEdit ? (
											<input
												type="number"
												// ЛОГІКА VALUE: 
												// 1. Якщо у стейті (row.fact) є будь-яке значення (включаючи 0) — показуємо його.
												// 2. Якщо значення undefined — підтягуємо дані напарника.
												// 3. Якщо і там порожньо — пустий рядок для вводу.
												value={
													(realRemaining[pid] ?? partnerRealRemaining[pid] ?? 0)
												}

												readOnly={isArchiveMode}

												// Коментар: 1. Коли клікаємо в інпут, стираємо 0 або значення напарника для зручного вводу
												onFocus={(e) => {
													if (isArchiveMode) return;
													if (Number(e.target.value) === 0 || row.fact === undefined) {
														setRealRemaining(prev => ({ ...prev, [pid]: '' }));
													}
												}}

												// Коментар: Оновлення стейту при введенні даних
												onChange={(e) => {
													if (isArchiveMode) return;
													const val = e.target.value;
													setRealRemaining(prev => ({
														...prev,
														[pid]: val === '' ? '' : Number(val)
													}));
												}}

												// Коментар: 2. Коли йдемо з інпуту, зберігаємо дані в Firebase
												onBlur={async (e) => {
													if (isArchiveMode) return;
													let val = e.target.value;

													if (val === '') {
														val = "0";
														setRealRemaining(prev => ({ ...prev, [pid]: 0 }));
													}

													await firebase.database()
														.ref(`remainingMaterials/${mainWorkerId}/${pid}`)
														.set(Number(val));
												}}

												style={{
													width: '50px',
													border: isArchiveMode ? '1px solid #ccc' : '1px solid #17a2b8',
													backgroundColor: isArchiveMode ? '#f9f9f9' : 'white',
													textAlign: 'center',
													borderRadius: '4px',
													cursor: isArchiveMode ? 'not-allowed' : 'text'
												}}
											/>
										) : (
											// Коментар: Для звичайних юзерів відображаємо span з тими ж даними
											<span style={{
												display: 'inline-block',
												minWidth: '50px',
												fontWeight: '600',
												// Визначаємо колір: якщо власного значення немає, але є у напарника - сірий
												color: (realRemaining[pid] === undefined && partnerRealRemaining[pid] !== undefined) ? '#7f8c8d' : '#2c3e50'
											}}>
												{/* ЛОГІКА: 
      1. Спершу дивимось у локальний стейт введених значень (realRemaining)
      2. Якщо там пусто, дивимось у завантажені дані напарника (partnerRealRemaining)
      3. Якщо і там пусто, виводимо 0
    */}
												{realRemaining[pid] ?? partnerRealRemaining[pid] ?? 0}
											</span>
										)}
									</td>

									<td data-label="Різниця" style={{ textAlign: 'center', fontWeight: 'bold', color: row.diff > 0 ? 'red' : 'green' }}>
										{row.diff === 0 ? '✓' : (
											<div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '5px' }}>
												<span>{row.diff > 0 ? `-${row.diff}` : `+${Math.abs(row.diff)}`}</span>
												{
													isAdminFullAccess && !isArchiveMode && (

														<button
															onClick={() => {
																if (window.confirm("Синхронізувати лише цей рядок?")) {
																	handleSyncRow(pid);
																}
															}}
															title="Синхронізувати лише цей рядок"
															style={{
																padding: '2px 5px',
																fontSize: '10px',
																cursor: 'pointer',
																background: '#e9ecef',
																border: '1px solid #ced4da',
																borderRadius: '3px'
															}}
														>
															🔄
														</button>
													)
												}
											</div>
										)}
									</td>
								</tr>
							);
						})}
					</tbody>
				</table>
			)}


		</div>
	);
};

// =========================================================================
// КОМПОНЕНТ: UsedMaterialsTable (Ваш оригінальний, з невеликими правками пропсів)
// =========================================================================

const UsedMaterialsTable = ({
	selectedUser,
	inputRef,
	customers,
	invoices,
	invoicesReturn,
	invoicesSummary,
	usedMaterials,
	usedMaterialsHistory,
	allUsedMaterialsHistory,
	allArchiveUsedMaterialsHistory,
	isLoadingAllArchives,
	isSearchAllArchives,
	setIsSearchAllArchives,
	onLoadAllArchives,
	stock,
	fetchUsedMaterials,
	addUsedMaterial,
	fetchUsedMaterialsHistoryAction,
	isAdminFullAccess,
	isAdminInvoices,
	isAdminUsedMaterials,
	dynamicProductIds, // ЗМІНА: тепер отримуємо це як пропс від батька
	dynamicUserIds, // ЗМІНА: тепер отримуємо це як пропс від батька
	setLiveDynamicProductIds,
	objectAgreements,
	setLiveDynamicUserIds,
	isArchiveMode,
	isVisible,
	onToggle,
	archiveStatus,
	combinedSummary,
	remainingMaterialsStart,
	fetchRemainingMaterialsStart
}) => {

	const dispatch = useDispatch(); // Додайте цей рядок сюди!	

	const [inputValues, setInputValues] = useState({});
	const [agreementValues, setAgreementValues] = useState({});
	const [commonAgreement, setCommonAgreement] = useState('');
	const [searchAgreement, setSearchAgreement] = useState('');
	const [newObjectName, setNewObjectName] = useState('');
	const [isEditingIds, setIsEditingIds] = useState(false);
	const [newIdsString, setNewIdsString] = useState("");

	const [isEditingUserIds, setIsEditingUserIds] = useState(false);
	const [newUserIdsString, setNewUserIdsString] = useState("");

	const [historyModal, setHistoryModal] = useState({ isOpen: false, data: [], productId: null });
	const [editingEntryId, setEditingEntryId] = useState(null);
	const [agreementsModalOpen, setAgreementsModalOpen] = useState(false);
	const [editingAgreementIndex, setEditingAgreementIndex] = useState(null);
	const [editingAgreementValue, setEditingAgreementValue] = useState('');
	const [commentValues, setCommentValues] = useState({}); // Стейт для коментарів у таблиці

	// 💡 СТАНИ ТА ФУНКЦІЯ ДЛЯ РЕДАГУВАННЯ SHORT NAME:
	const [editingShortId, setEditingShortId] = useState(null);
	const [editShortValue, setEditShortValue] = useState("");

	// Стан для перемикання між dynamicProductIds і всіма продуктами
	const [showAllProducts, setShowAllProducts] = useState(false);

	// 2. ФУНКЦІЇ-ОБРОБНИКИ СТВОРЮЮТЬСЯ ПІСЛЯ ХУКІВ
	// Передаємо productId (значення 156)

	const handleSaveShortName = (productId) => {
		setEditingShortId(null);

		// Оновлюємо ShortName через Redux-екшен (використовуємо dispatch)
		dispatch(updateProductShortName(productId, editShortValue));
	};

	// Знаходимо користувача в масиві за його ID
	const userObj = customers?.find(c => String(c.id) === String(selectedUser));
	console.log('my_combinedSummary', combinedSummary)
	// Отримуємо ім'я (якщо знайшли) або просто показуємо ID
	const displayUserName = userObj ? userObj.name : `Користувач #${selectedUser}`;



	useEffect(() => {
		if (isVisible && !isArchiveMode && selectedUser) {
			// const userId = Number(selectedUser);

			// // Виводимо alert тільки якщо це НЕ 7 і НЕ 155
			// if (userId !== 7 && userId !== 155) {
			// 	alert("useEffect: Ім'я користувача: " + displayUserName);
			// }

			if (typeof fetchRemainingMaterialsStart === 'function') {
				fetchRemainingMaterialsStart(selectedUser);
			}
		}
	}, [selectedUser, isVisible, isArchiveMode, fetchRemainingMaterialsStart]);

	// 3. Динамічна підготовка даних (useMemo тепер залежить від dynamicProductIds)
	const fullMaterialsList = useMemo(() => {
		if (!stock || stock.length === 0) return [];

		const stockMap = new Map(stock.map(s => [Number(s.id), s]));
		const summaryMap = new Map((invoicesSummary || []).map(s => [Number(s.productId), s]));

		const idsToRender = showAllProducts
			? Array.from(new Set([
				...stock.map(s => Number(s.id)),
				...(dynamicProductIds || []).map(id => Number(id)),
				...(invoicesSummary || []).map(s => Number(s.productId))
			])).filter(id => !Number.isNaN(id))
			: (dynamicProductIds || []).map(id => Number(id));

		const list = idsToRender.map(id => {
			const productFromStock = stockMap.get(id);
			const userInventory = summaryMap.get(id);

			const rawImage =
				productFromStock?.image ||
				productFromStock?.img ||
				productFromStock?.imageUrl ||
				productFromStock?.photo ||
				(Array.isArray(productFromStock?.images) ? productFromStock.images[0] : '') ||
				userInventory?.image ||
				'';

			const imageUrl =
				rawImage && !rawImage.startsWith('http') && !rawImage.startsWith('/')
					? `https://react-shop-54401.web.app/${rawImage}`
					: rawImage;

			return {
				productId: id,
				name: productFromStock?.name || userInventory?.name || `Товар #${id}`,
				name_short: productFromStock?.name_short || userInventory?.name_short || "",
				units: productFromStock?.units || userInventory?.units || '',
				totalQuantity: userInventory ? userInventory.totalQuantity : 0,
				imageUrl
			};
		});

		return list.sort((a, b) => {
			if (b.totalQuantity > 0 && a.totalQuantity === 0) return 1;
			if (a.totalQuantity > 0 && b.totalQuantity === 0) return -1;
			return a.name.localeCompare(b.name);
		});
	}, [stock, invoicesSummary, dynamicProductIds, selectedUser, showAllProducts]);

	useEffect(() => {
		// 1. Перевіряємо умови запуску
		if (!historyModal.isOpen || !historyModal.productId || !usedMaterialsHistory) return;

		const productId = historyModal.productId;
		const rawDataForProduct = usedMaterialsHistory[productId] || {};

		// 2. Готуємо нові дані
		let historyArray = Object.keys(rawDataForProduct).map(key => ({
			id: key,
			...rawDataForProduct[key]
		}));

		historyArray.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
		const finalData = recalculateWithTime(historyArray);

		// 3. КРИТИЧНО ВАЖЛИВО: Перевіряємо, чи дані ДІЙСНО змінилися
		// Ми порівнюємо кількість елементів або вміст, щоб не викликати setHistoryModal, якщо нічого не змінилось
		const currentDataLength = historyModal.data?.length || 0;

		// Якщо довжина масивів різна (видалення/додавання) 
		// або якщо дані всередині змінилися (можна перевірити через JSON.stringify для надійності)
		if (JSON.stringify(finalData) !== JSON.stringify(historyModal.data)) {
			console.log("--- [useEffect] Дані змінилися, оновлюємо модалку");
			setHistoryModal(prev => ({
				...prev,
				data: finalData
			}));
		} else {
			console.log("--- [useEffect] Дані ідентичні, оновлення не потрібне");
		}

	}, [usedMaterialsHistory, historyModal.isOpen, historyModal.productId]);

	const handleSearchByAgreement = async () => {
		try {
			const rawTerm = searchAgreement.trim();
			if (!rawTerm) {
				alert("Введіть номер угоди для пошуку");
				return;
			}

			// Розбиваємо введений рядок по комах, прибираємо зайві пробіли та порожні значення
			const agreementsList = rawTerm
				.split(',')
				.map(item => item.trim())
				.filter(item => item !== '');

			if (agreementsList.length === 0) {
				alert("Введіть коректний номер угоди для пошуку");
				return;
			}

			const normalizedTerms = agreementsList.map(term => term.toLowerCase());

			// Перевіряємо, чи назва/номер угоди містить хоча б один пошуковий фрагмент
			const matchesAnyTerm = (agreementValue) => {
				const normalizedAg = String(agreementValue || '').trim().toLowerCase();
				if (!normalizedAg) return false;
				return normalizedTerms.some(term => normalizedAg.includes(term));
			};

			// Безпечне об'єднання історій з дедуплікацією по logKey (щоб не дублювати LIVE-записи)
			const mergeHistorySources = (baseHistory = {}, extraHistory = {}, extraTag = "АРХІВ") => {
				const merged = {};

				const appendSource = (sourceObj, sourceTag = "", isArchive = false) => {
					if (!sourceObj || typeof sourceObj !== 'object') return;

					Object.entries(sourceObj).forEach(([uId, userProducts]) => {
						if (!userProducts || typeof userProducts !== 'object') return;
						if (!merged[uId]) merged[uId] = {};

						Object.entries(userProducts).forEach(([productId, logsObj]) => {
							if (!logsObj || typeof logsObj !== 'object') return;
							if (!merged[uId][productId]) merged[uId][productId] = {};

							Object.entries(logsObj).forEach(([logKey, logData]) => {
								if (!logData || typeof logData !== 'object') return;

								const targetKey = isArchive ? `archive_${sourceTag}_${logKey}` : logKey;
								const existing = merged[uId][productId][targetKey];

								// Якщо запис уже є і новіший за createdAt — оновлюємо
								if (existing && (existing.createdAt || 0) > (logData.createdAt || 0)) {
									return;
								}

								merged[uId][productId][targetKey] = {
									...logData,
									_archiveSource: logData._archiveSource || (isArchive ? sourceTag : "")
								};
							});
						});
					});
				};

				appendSource(baseHistory, "", false);
				appendSource(extraHistory, extraTag, true);

				return merged;
			};

			const baseAllHistory = allUsedMaterialsHistory || {};
			const currentSingleHistory = usedMaterialsHistory || {};

			// 1. Формуємо актуальний LIVE-знімок:
			// - якщо є selectedUser і ми не в режимі архіву, його гілка має пріоритет над старим rawAllUsedMaterialsHistory
			let effectiveLiveHistory = { ...baseAllHistory };
			if (!isArchiveMode && selectedUser) {
				effectiveLiveHistory = {
					...effectiveLiveHistory,
					[selectedUser]: currentSingleHistory
				};
			}

			// 2. Якщо увімкнений пошук по всіх архівах — підмішуємо архівні дані
			let effectiveAllHistory = effectiveLiveHistory;
			if (isSearchAllArchives && typeof onLoadAllArchives === 'function') {
				const archiveHistory = await onLoadAllArchives();

				if (effectiveLiveHistory && Object.keys(effectiveLiveHistory).length > 0) {
					effectiveAllHistory = mergeHistorySources(effectiveLiveHistory, archiveHistory || {}, "АРХІВ");
				} else if (currentSingleHistory && Object.keys(currentSingleHistory).length > 0) {
					const wrappedSingle = selectedUser ? { [selectedUser]: currentSingleHistory } : {};
					effectiveAllHistory = mergeHistorySources(wrappedSingle, archiveHistory || {}, "АРХІВ");
				} else {
					effectiveAllHistory = archiveHistory || {};
				}
			}

			const hasGlobalHistory = effectiveAllHistory && Object.keys(effectiveAllHistory).length > 0;
			let foundMaterials = [];

			const escapeHtml = (str) =>
				String(str ?? '')
					.replace(/&/g, '&amp;')
					.replace(/</g, '&lt;')
					.replace(/>/g, '&gt;')
					.replace(/"/g, '&quot;');

			const formatCrewLabel = (uId) => {
				if (!uId && uId !== 0) return "";
				const userObj = (customers || []).find(c => String(c.id) === String(uId));
				const namePart = userObj?.name ? userObj.name.trim() : "";
				return namePart ? `${namePart}(${uId})` : `ID(${uId})`;
			};

			const processProductHistory = (productId, productHistoryRaw, uId = "") => {
				if (!productHistoryRaw || typeof productHistoryRaw !== 'object') return;

				const historyArray = Object.values(productHistoryRaw);
				const matches = historyArray.filter(log => matchesAnyTerm(log.agreement));

				if (matches.length > 0) {
					const productInfo = fullMaterialsList.find(
						s => String(s.productId) === String(productId) || String(s.id) === String(productId)
					);

					matches.forEach(match => {
						const date = match.createdAt
							? new Date(match.createdAt).toLocaleString("uk-UA", {
								day: '2-digit',
								month: '2-digit',
								year: '2-digit',
								hour: '2-digit',
								minute: '2-digit'
							})
							: "---";

						const resolvedUserId = match.userId ?? match.workerId ?? uId;
						const archiveNote = match._archiveSource ? ` [Архів: ${match._archiveSource}]` : "";

						foundMaterials.push({
							productId: String(productId),
							agreement: String(match.agreement || '').trim(),
							userId: resolvedUserId ? String(resolvedUserId) : "",
							crewLabel: formatCrewLabel(resolvedUserId),
							name: productInfo?.name || `Товар #${productId}`,
							name_short: productInfo?.name_short || "",
							quantity: Number(match.value || 0),
							units: productInfo?.units || '',
							date,
							comment: `${match.comment || ""}${archiveNote}`.trim()
						});
					});
				}
			};

			if (hasGlobalHistory) {
				Object.entries(effectiveAllHistory).forEach(([uId, userProducts]) => {
					if (!userProducts || typeof userProducts !== 'object') return;

					const productIdsToScan =
						dynamicProductIds && dynamicProductIds.length > 0
							? Array.from(new Set([...dynamicProductIds.map(String), ...Object.keys(userProducts)]))
							: Object.keys(userProducts);

					productIdsToScan.forEach(productId => {
						processProductHistory(productId, userProducts[productId], uId);
					});
				});
			} else {
				const productIdsToScan =
					dynamicProductIds && dynamicProductIds.length > 0
						? Array.from(new Set([...dynamicProductIds.map(String), ...Object.keys(currentSingleHistory)]))
						: Object.keys(currentSingleHistory);

				productIdsToScan.forEach(productId => {
					processProductHistory(productId, currentSingleHistory[productId], selectedUser || "");
				});
			}

			// Унікальні реальні назви/номери угод, які знайшлися
			const foundAgreementsList = Array.from(new Set(foundMaterials.map(m => m.agreement)));

			const searchLabel = agreementsList.length > 1
				? `угодах (${agreementsList.join(', ')})`
				: `угоді №${agreementsList[0]}`;

			if (foundMaterials.length === 0) {
				alert(`По ${searchLabel} не списано товарів`);
				return;
			}

			// Запити/фрагменти, по яких не знайдено жодної угоди
			const notFoundAgreements = agreementsList.filter(rawItem => {
				const normItem = rawItem.toLowerCase();
				return !foundAgreementsList.some(foundAg => foundAg.toLowerCase().includes(normItem));
			});

			// Запити/фрагменти, по яких Є списання
			const activeSearchTerms = agreementsList.filter(rawItem => {
				const normItem = rawItem.toLowerCase();
				return foundAgreementsList.some(foundAg => foundAg.toLowerCase().includes(normItem));
			});

			const titleTermsText = agreementsList.join(', ');
			const checkedAgreementsTopHtml = `<div class="checked-agreements-top"><b>Перевірка угод:</b> ${escapeHtml(titleTermsText)}</div>`;

			const headingTerms = activeSearchTerms.length > 0 ? activeSearchTerms : foundAgreementsList;

			let reportHeadingHtml = '';
			if (headingTerms.length > 1) {
				const hasPartialMatch = headingTerms.some(term => {
					const normTerm = term.toLowerCase();
					const matchingFound = foundAgreementsList.filter(ag => ag.toLowerCase().includes(normTerm));
					const hasExactMatch = matchingFound.some(ag => ag.toLowerCase() === normTerm);
					return matchingFound.length > 0 && !hasExactMatch;
				});

				const formattedList = headingTerms
					.map(term => {
						const normTerm = term.toLowerCase();
						const matchingFound = foundAgreementsList.filter(ag => ag.toLowerCase().includes(normTerm));
						const hasExactMatch = matchingFound.some(ag => ag.toLowerCase() === normTerm);
						const safeTerm = escapeHtml(term);

						if (matchingFound.length > 0 && !hasExactMatch) {
							return /^\d+$/.test(term)
								? `частина угоди <span class="highlight-term">№${safeTerm}</span>`
								: `вираз <span class="highlight-term">"${safeTerm}"</span>`;
						}
						return safeTerm;
					})
					.join(', ');

				reportHeadingHtml = hasPartialMatch
					? `Товари по ${formattedList}`
					: `Товари списані по угодам № ${formattedList}`;
			} else {
				const singleTerm = headingTerms[0];
				const normTerm = singleTerm.toLowerCase();
				const matchingFound = foundAgreementsList.filter(ag => ag.toLowerCase().includes(normTerm));
				const hasExactMatch = matchingFound.some(ag => ag.toLowerCase() === normTerm);
				const isNumericOnly = /^\d+$/.test(singleTerm);
				const safeTerm = escapeHtml(singleTerm);

				if (matchingFound.length > 0 && !hasExactMatch) {
					reportHeadingHtml = isNumericOnly
						? `Товари які містять частину угоди <span class="highlight-term">№${safeTerm}</span>`
						: `Товари які містять вираз <span class="highlight-term">"${safeTerm}"</span>`;
				} else {
					reportHeadingHtml = isNumericOnly
						? `Товари списані по угоді №${safeTerm}`
						: `Товари списані по угоді ${safeTerm}`;
				}
			}

			// 1. Групуємо по (угода + виконавець)
			const groupedMap = new Map();

			foundAgreementsList.forEach(ag => {
				const itemsForAgreement = foundMaterials.filter(m => m.agreement === ag);
				if (itemsForAgreement.length === 0) return;

				const byCrew = new Map();
				itemsForAgreement.forEach(item => {
					const crewKey = item.crewLabel || "Без виконавця";
					if (!byCrew.has(crewKey)) {
						byCrew.set(crewKey, []);
					}
					byCrew.get(crewKey).push(item);
				});

				byCrew.forEach((items, crewLabel) => {
					const groupKey = `${ag}__${crewLabel}`;
					groupedMap.set(groupKey, {
						agreement: ag,
						crewLabel,
						items
					});
				});
			});

			const groupsArray = Array.from(groupedMap.values());

			// 2. Підбиваємо ідентичні товари
			const totalsMap = new Map();

			foundMaterials.forEach(m => {
				const key = `${m.productId}__${m.name}__${m.units}`;
				if (!totalsMap.has(key)) {
					totalsMap.set(key, {
						productId: m.productId,
						name: m.name,
						name_short: m.name_short,
						quantity: 0,
						units: m.units
					});
				}
				const current = totalsMap.get(key);
				current.quantity = Number((current.quantity + Number(m.quantity || 0)).toFixed(4));
			});

			const totalMaterialsArray = Array.from(totalsMap.values());

			// 3. Короткий список
			const resolveShortLabel = (item) => {
				const rawShort = item.name_short != null ? String(item.name_short).trim() : '';
				const isEmptyOrNo = rawShort === '' || rawShort.toLowerCase() === 'no';
				if (!isEmptyOrNo) return rawShort;
				return item.name != null ? String(item.name).trim() : '';
			};

			const shortTotalsMap = new Map();

			totalMaterialsArray.forEach(m => {
				const labelName = resolveShortLabel(m);
				if (!labelName) return;

				if (!shortTotalsMap.has(labelName)) {
					shortTotalsMap.set(labelName, 0);
				}
				shortTotalsMap.set(
					labelName,
					Number((shortTotalsMap.get(labelName) + Number(m.quantity || 0)).toFixed(4))
				);
			});

			const shortNamesText = Array.from(shortTotalsMap.entries())
				.map(([labelName, qty]) => `${labelName}-${qty}`)
				.join(', ');

			const shortListDisplay = shortNamesText || '— (немає товарів для короткого списку)';

			if (navigator.clipboard && navigator.clipboard.writeText) {
				navigator.clipboard.writeText(shortNamesText).catch(() => { });
			}

			// 4. HTML-звіт
			const currentDate = new Date().toLocaleString('uk-UA');
			const modeLabel = isSearchAllArchives
				? "LIVE + ВСІ АРХІВИ"
				: (isArchiveMode ? "АРХІВ" : "LIVE");

			const notFoundTopHtml = notFoundAgreements.length > 0
				? `<div class="not-found-top">По цих угодах товарів не списано: ${notFoundAgreements.map(ag => escapeHtml(ag)).join(', ')}</div>`
				: '';

			const agreementSectionsHtml = groupsArray
				.map(group => {
					const titleText = group.crewLabel
						? `Угода №${escapeHtml(group.agreement)}, ${escapeHtml(group.crewLabel)}`
						: `Угода №${escapeHtml(group.agreement)}`;

					const rowsHtml = group.items
						.map(m => `
					<tr>
						<td>${escapeHtml(m.date)}</td>
						<td>${escapeHtml(m.name)}</td>
						<td style="text-align: right;"><b>${escapeHtml(m.quantity)}</b> ${escapeHtml(m.units)}</td>
						<td>${escapeHtml(m.comment)}</td>
					</tr>
				`)
						.join('');

					return `
				<div class="agreement-section">
					<div class="agreement-title">📄 ${titleText}</div>
					<table>
						<thead>
							<tr>
								<th style="width: 18%">Дата</th>
								<th>Товар</th>
								<th style="width: 15%; text-align: right;">Кількість</th>
								<th style="width: 25%">Примітка</th>
							</tr>
						</thead>
						<tbody>
							${rowsHtml}
						</tbody>
					</table>
				</div>
			`;
				})
				.join('');

			const foundAgreementsInlineText = foundAgreementsList.map(ag => escapeHtml(ag)).join(', ');

			const summarySectionHtml = totalMaterialsArray.length > 0
				? `
			<div class="summary-section">
				<div class="summary-title">📊 Підсумок по всіх знайдених угодах</div>
				<div class="agreements-tags">
					<b>Угоди, по яких використано матеріали:</b> ${foundAgreementsInlineText}
				</div>
				<table>
					<thead>
						<tr>
							<th>Товар</th>
							<th style="width: 18%; text-align: right;">Загальна кількість</th>
						</tr>
					</thead>
					<tbody>
						${totalMaterialsArray.map(m => `
							<tr>
								<td>${escapeHtml(m.name)}</td>
								<td style="text-align: right;"><b>${escapeHtml(m.quantity)}</b> ${escapeHtml(m.units)}</td>
							</tr>
						`).join('')}
					</tbody>
				</table>
			</div>
		`
				: '';

			const reportHtml = `
		<html>
		<head>
			<meta charset="utf-8" />
			<title>Перевірка угод - ${escapeHtml(titleTermsText)}</title>
			<style>
				body { font-family: sans-serif; padding: 20px; color: #333; }
				.header { text-align: center; border-bottom: 2px solid #444; margin-bottom: 20px; padding-bottom: 10px; }
				.checked-agreements-top { margin-bottom: 8px; font-size: 13px; color: #4a5568; word-break: break-word; }
				.highlight-term { color: #e53e3e; font-weight: bold; }
				.not-found-top { margin: 8px 0; color: #e53e3e; font-weight: bold; }
				.agreement-section { margin-bottom: 24px; page-break-inside: avoid; }
				.agreement-title { background: #17a2b8; color: white; padding: 8px 12px; font-weight: bold; border-radius: 4px 4px 0 0; }
				.summary-section { margin-top: 24px; padding-top: 16px; border-top: 2px dashed #6c757d; page-break-inside: avoid; }
				.summary-title { background: #2c5282; color: white; padding: 8px 12px; font-weight: bold; border-radius: 4px 4px 0 0; }
				.agreements-tags { background: #edf2f7; padding: 10px 12px; border: 1px solid #dee2e6; border-top: none; }
				table { width: 100%; border-collapse: collapse; font-size: 13px; }
				th, td { border: 1px solid #dee2e6; padding: 8px; text-align: left; }
				th { background: #f8f9fa; }
				.short-box { margin-top: 20px; background: #f8f9fa; border: 1px solid #ced4da; border-radius: 4px; padding: 12px; }
				.short-text { font-family: monospace; font-size: 13px; margin-top: 6px; word-break: break-word; }
				.copy-btn { margin-top: 8px; padding: 6px 14px; background: #007bff; color: white; border: none; border-radius: 4px; cursor: pointer; }
				.no-print { text-align: center; margin: 20px; }
				@media print { .no-print, .copy-btn { display: none; } }
			</style>
		</head>
		<body>
			<div class="header">
				${checkedAgreementsTopHtml}
				<h2>📦 ${reportHeadingHtml}</h2>
				${notFoundTopHtml}
				<p><b>Режим:</b> ${escapeHtml(modeLabel)} | <b>Дата:</b> ${escapeHtml(currentDate)}</p>
			</div>
			${agreementSectionsHtml}
			${summarySectionHtml}
			<div class="short-box">
				<b>📋 Короткий список (скопійовано в буфер обміну):</b>
				<div class="short-text" id="shortListVal">${escapeHtml(shortListDisplay)}</div>
				<button class="copy-btn" onclick="navigator.clipboard?.writeText(document.getElementById('shortListVal').innerText)">📋 Скопіювати ще раз</button>
			</div>
			<div class="no-print">
				<button onclick="window.print()" style="padding: 10px 20px; background: #28a745; color: white; border: none; border-radius: 4px; cursor: pointer;">🖨️ Друкувати</button>
			</div>
		</body>
		</html>
	`;

			const newWindow = window.open("", "_blank", "width=1100,height=850");
			if (newWindow) {
				newWindow.document.write(reportHtml);
				newWindow.document.close();
			} else {
				prompt("Вікно заблоковано браузером. Короткий список:", shortNamesText);
			}
		} catch (err) {
			console.error("🛑 Error in handleSearchByAgreement:", err);
			alert("Помилка: " + err.message);
		}
	};

	const handleQuickCheckAgreement = () => {
		const rawTerm = searchAgreement.trim();
		if (!rawTerm) {
			alert("Введіть номер угоди для пошуку");
			return;
		}

		const formatCrewLabel = (uId) => {
			if (!uId && uId !== 0) return "поточна гілка";
			const userObj = (customers || []).find(c => String(c.id) === String(uId));
			const namePart = userObj?.name ? userObj.name.trim() : "";
			return namePart ? `${namePart}(${uId})` : `ID(${uId})`;
		};

		const userLabel = formatCrewLabel(selectedUser);

		// Підтримка кількох угод/фрагментів/виразів через кому
		const agreementsList = rawTerm
			.split(',')
			.map(item => item.trim())
			.filter(item => item !== '');

		if (agreementsList.length === 0) {
			alert("Введіть коректний номер угоди для пошуку");
			return;
		}

		const normalizedTerms = agreementsList.map(term => term.toLowerCase());

		// Частковий збіг (включно з фразами/виразами та номерами)
		const matchesAnyTerm = (agreementValue) => {
			const normalizedAg = String(agreementValue || '').trim().toLowerCase();
			if (!normalizedAg) return false;
			return normalizedTerms.some(term => normalizedAg.includes(term));
		};

		// 1. Беремо актуальну історію поточного користувача (без зайвого Firebase-трафіку)
		const allHistory = usedMaterialsHistory || {};
		const foundMaterials = [];

		// Скануємо і dynamicProductIds, і ключі з usedMaterialsHistory (щоб не пропустити нові товари)
		const productIdsToScan =
			dynamicProductIds && dynamicProductIds.length > 0
				? Array.from(new Set([...dynamicProductIds.map(String), ...Object.keys(allHistory)]))
				: Object.keys(allHistory);

		productIdsToScan.forEach(productId => {
			const productHistoryRaw = allHistory[productId];
			if (!productHistoryRaw || typeof productHistoryRaw !== 'object') return;

			const historyArray = Object.values(productHistoryRaw);
			const matches = historyArray.filter(log => matchesAnyTerm(log.agreement));

			if (matches.length > 0) {
				const productInfo = fullMaterialsList.find(
					s => String(s.productId) === String(productId) || String(s.id) === String(productId)
				);

				matches.forEach(match => {
					const date = match.createdAt
						? new Date(match.createdAt).toLocaleString("uk-UA", {
							day: '2-digit',
							month: '2-digit',
							year: '2-digit',
							hour: '2-digit',
							minute: '2-digit'
						})
						: "---";

					foundMaterials.push({
						agreement: String(match.agreement || '').trim(),
						name: productInfo?.name || `Товар #${productId}`,
						name_short: productInfo?.name_short || "",
						quantity: Number(match.value || 0),
						units: productInfo?.units || '',
						date,
						comment: match.comment || ""
					});
				});
			}
		});

		const searchLabel = agreementsList.length > 1
			? `угодах (${agreementsList.join(', ')})`
			: `угоді №${agreementsList[0]}`;

		const branchHeader = `${userLabel} — знайдено: ${foundMaterials.length}`;

		if (foundMaterials.length === 0) {
			alert(`По ${searchLabel} [${userLabel}] не списано товарів`);
			return;
		}

		// 2. Детальний список з датами, угодою та кількістю
		const listText = foundMaterials
			.map(m => {
				const commentPart = m.comment ? ` (Прим: ${m.comment})` : "";
				const agPart = agreementsList.length > 1 || m.agreement !== agreementsList[0]
					? ` [Угода: ${m.agreement}]`
					: "";
				return `• [${m.date}]${agPart} ${m.name}: ${m.quantity} ${m.units}${commentPart}`;
			})
			.join('\n');

		// 3. Короткий список: агрегуємо однакові назви, фільтруємо порожні та "no"
		const shortTotalsMap = new Map();
		foundMaterials.forEach(m => {
			const rawShort = m.name_short ? String(m.name_short).trim() : '';
			const isEmptyOrNo = rawShort === '' || rawShort.toLowerCase() === 'no';
			const nameToUse = !isEmptyOrNo ? rawShort : (m.name ? String(m.name).trim() : '');
			if (!nameToUse) return;

			const prev = shortTotalsMap.get(nameToUse) || 0;
			shortTotalsMap.set(nameToUse, Number((prev + Number(m.quantity || 0)).toFixed(4)));
		});

		const shortNamesText = Array.from(shortTotalsMap.entries())
			.map(([name, qty]) => `${name}-${qty}`)
			.join(', ');

		const shortListDisplay = shortNamesText || '— (немає товарів для короткого списку)';

		// 4. Копіюємо в буфер обміну та показуємо alert
		const alertMessage =
			`📦 Товари списані по ${searchLabel} (${branchHeader}):\n\n` +
			`${listText}\n\n` +
			`📋 Короткий список:\n${shortListDisplay}\n\n` +
			`✅ Короткий список скопійовано в буфер обміну!`;

		const fallbackMessage =
			`📦 Товари списані по ${searchLabel} (${branchHeader}):\n\n` +
			`${listText}\n\n` +
			`📋 Короткий список:\n${shortListDisplay}`;

		if (navigator.clipboard && navigator.clipboard.writeText) {
			navigator.clipboard.writeText(shortNamesText)
				.then(() => alert(alertMessage))
				.catch(() => {
					alert(fallbackMessage);
					prompt("Скопіюйте короткий список (Ctrl+C):", shortNamesText);
				});
		} else {
			alert(fallbackMessage);
			prompt("Скопіюйте короткий список (Ctrl+C):", shortNamesText);
		}
	};

	const handleAddObjectAgreement = async () => {
		const rawName = newObjectName.trim();
		if (!rawName) {
			alert("Введіть назву нового об'єкта");
			return;
		}

		if (isArchiveMode) {
			alert("Неможливо додати об'єкт у режимі перегляду архіву.");
			return;
		}

		// Додаємо префікс "Об'єкт: ", якщо його ще немає
		const formattedName = rawName.toLowerCase().startsWith("об'єкт:")
			? rawName
			: `Об'єкт: ${rawName}`;

		const currentList = objectAgreements || [];

		// Перевірка на дублікат (без урахування регістру)
		const exists = currentList.some(
			item => item.trim().toLowerCase() === formattedName.toLowerCase()
		);

		if (exists) {
			alert(`"${formattedName}" вже є у списку!`);
			setCommonAgreement(formattedName);
			setNewObjectName('');
			return;
		}

		try {
			const updatedList = [...currentList, formattedName];
			await firebase.database().ref('settings/objectAgreements').set(updatedList);

			// Одразу підставляємо новий об'єкт у "Загальну угоду" і очищаємо поле
			setCommonAgreement(formattedName);
			setNewObjectName('');
			alert(`✅ Додано: "${formattedName}"`);
		} catch (err) {
			console.error("Помилка додавання об'єкта:", err);
			alert("Помилка при збереженні об'єкта в базу.");
		}
	};

	const handleSaveAgreementEdit = async (index) => {
		const rawName = (editingAgreementValue || '').trim();
		if (!rawName) {
			alert("Назва об'єкта не може бути порожньою");
			return;
		}

		if (isArchiveMode) {
			alert("Неможливо редагувати об'єкти в режимі архіву");
			return;
		}

		const formattedName = rawName.toLowerCase().startsWith("об'єкт:")
			? rawName
			: `Об'єкт: ${rawName}`;

		const currentList = [...(objectAgreements || [])];
		const oldName = currentList[index];

		// Перевірка на дублікат серед інших елементів
		const isDuplicate = currentList.some(
			(item, idx) => idx !== index && item.trim().toLowerCase() === formattedName.toLowerCase()
		);
		if (isDuplicate) {
			alert(`"${formattedName}" вже є у списку!`);
			return;
		}

		try {
			currentList[index] = formattedName;
			await firebase.database().ref('settings/objectAgreements').set(currentList);

			// Тимчасово вимкнено оновлення записів в історії списань
			/*
			if (oldName && oldName !== formattedName && selectedUser && usedMaterialsHistory) {
				if (window.confirm(`Оновити назву "${oldName}" на "${formattedName}" також у записах історії списань?`)) {
					const historyUpdates = {};
					Object.entries(usedMaterialsHistory).forEach(([prodId, logsObj]) => {
						Object.entries(logsObj || {}).forEach(([logId, logData]) => {
							if (String(logData?.agreement || '').trim() === oldName) {
								historyUpdates[`usedMaterialsHistory/${selectedUser}/${prodId}/${logId}/agreement`] = formattedName;
							}
						});
					});
	
					if (Object.keys(historyUpdates).length > 0) {
						await firebase.database().ref().update(historyUpdates);
						fetchUsedMaterialsHistoryAction(selectedUser);
					}
				}
			}
			*/

			if (commonAgreement === oldName) setCommonAgreement(formattedName);
			if (searchAgreement === oldName) setSearchAgreement(formattedName);

			setEditingAgreementIndex(null);
			setEditingAgreementValue('');
		} catch (err) {
			console.error("Помилка редагування об'єкта:", err);
			alert("Не вдалося зберегти зміни");
		}
	};

	const handleDeleteAgreement = async (index) => {
		if (isArchiveMode) {
			alert("Неможливо видаляти об'єкти в режимі архіву");
			return;
		}

		const currentList = [...(objectAgreements || [])];
		const targetName = currentList[index];
		if (!targetName) return;

		if (!window.confirm(`Видалити "${targetName}" зі списку об'єктів?`)) return;

		try {
			const updatedList = currentList.filter((_, idx) => idx !== index);
			await firebase.database().ref('settings/objectAgreements').set(updatedList);

			if (editingAgreementIndex === index) {
				setEditingAgreementIndex(null);
				setEditingAgreementValue('');
			}
		} catch (err) {
			console.error("Помилка видалення об'єкта:", err);
			alert("Не вдалося видалити об'єкт");
		}
	};

	const handleSaveIds = async () => {
		const idsArray = newIdsString
			.split(',')
			.map(id => id.trim())
			.filter(id => id !== "")
			.map(Number);

		if (idsArray.some(isNaN)) {
			alert("Помилка: вводити можна тільки числа, розділені комою.");
			return;
		}

		if (window.confirm("Оновити список товарів для всіх користувачів?")) {
			// 1. ПЕРЕВІРКА: Якщо ми в архіві — виходимо і нічого не зберігаємо
			if (isArchiveMode) {
				alert("Неможливо оновити список товарів у режимі перегляду архіву.");
				return;
			}

			try {
				// 2. Використовуємо наш прямий шлях до бази
				await firebase.database().ref('settings/productsForWorkOrders').set(idsArray);

				// 3. Оновлюємо ЛАЙВ-стейт (наш перейменований сеттер)
				setLiveDynamicProductIds(idsArray);

				setIsEditingIds(false);
				alert("Список оновлено!");
			} catch (err) {
				console.error(err);
				alert("Помилка збереження.");
			}
		}
	};

	const [savingProductIds, setSavingProductIds] = useState({});

	const handleToggleProductInDynamicList = async (productId, isChecked) => {
		if (isArchiveMode) {
			alert("Неможливо оновити список товарів у режимі перегляду архіву.");
			return;
		}

		const numericId = Number(productId);
		if (Number.isNaN(numericId)) return;

		const currentIds = (dynamicProductIds || []).map(Number);
		const nextIds = isChecked
			? Array.from(new Set([...currentIds, numericId]))
			: currentIds.filter((id) => id !== numericId);

		setSavingProductIds((prev) => ({ ...prev, [numericId]: true }));

		try {
			await firebase.database().ref('settings/productsForWorkOrders').set(nextIds);
			setLiveDynamicProductIds(nextIds);
			if (isEditingIds) {
				setNewIdsString(nextIds.join(', '));
			}
		} catch (err) {
			console.error('Помилка оновлення списку dynamicProductIds:', err);
			alert('Не вдалося оновити список товарів у Firebase.');
		} finally {
			setSavingProductIds((prev) => {
				const copy = { ...prev };
				delete copy[numericId];
				return copy;
			});
		}
	};

	const handleSaveUserIds = async () => {
		const idsArray = newUserIdsString
			.split(',')
			.map(id => id.trim())
			.filter(id => id !== "")
			.map(Number);

		if (idsArray.some(isNaN)) {
			alert("Помилка: вводити можна тільки числа (ID клієнтів), розділені комою.");
			return;
		}

		if (window.confirm("Оновити список Клієнтів для звітів?")) {
			if (isArchiveMode) {
				alert("Неможливо оновити список у режимі архіву.");
				return;
			}

			try {
				await firebase.database().ref('settings/clientsForWorkOrders').set(idsArray);

				// setLiveDynamicUserIds має бути переданий як пропс або визначений в компоненті
				setLiveDynamicUserIds(idsArray);

				setIsEditingUserIds(false);
				alert("Список клієнтів оновлено!");
			} catch (err) {
				console.error(err);
				alert("Помилка збереження.");
			}
		}
	};

	const handleAddMaterial = async (productId) => {
		const valueToAdd = Number(inputValues[productId]);
		const localAgreement = (agreementValues[productId] || "").trim();
		const agreement = localAgreement !== "" ? localAgreement : commonAgreement;
		// добавити: отримуємо коментар зі стейту
		const comment = (commentValues[productId] || "").trim();

		if (!valueToAdd || valueToAdd <= 0) {
			alert("Введіть коректну кількість");
			return;
		}
		if (!agreement || agreement.trim() === "") {
			alert("Введіть номер угоди (загальний або для цього товару)");
			return;
		}

		try {
			// добавити: додаємо comment як сьомим аргумент у вашу функцію
			await addUsedMaterial(selectedUser, productId, valueToAdd, agreement, null, null, comment);

			await fetchUsedMaterials(selectedUser);
			setInputValues(prev => ({ ...prev, [productId]: "" }));
			console.log("--- [handleAddMaterial] Викликаю оновлення історії ---");
			fetchUsedMaterialsHistoryAction(selectedUser);
			// ДОДАЄМО ЦЕ: Очищуємо поле угоди для цього productId
			setAgreementValues(prev => ({ ...prev, [productId]: "" }));
			// добавити: очищуємо поле коментаря після успішного додавання
			setCommentValues(prev => ({ ...prev, [productId]: "" }));
			alert("Дані успішно додано");
		} catch (err) {
			console.error("Помилка додавання:", err);
		}
	};

	const handleHistory = (productId) => {
		// Дані вже підготовлені у Redux (або в архіві через useMemo)
		// usedMaterialsHistory — це об'єкт { productId: { pushId: { data } } }
		const historyDataRaw = usedMaterialsHistory[productId] || {};

		// Перетворюємо об'єкт у масив з ID
		const historyArray = Object.keys(historyDataRaw).map(key => ({
			id: key,
			...historyDataRaw[key]
		}));

		// Сортуємо і рахуємо суми (ваша логіка)
		const finalData = recalculateWithTime(historyArray);

		setHistoryModal({
			isOpen: true,
			productId: productId,
			data: finalData
		});
	};

	const handleUndo = async (productId) => {
		if (isArchiveMode) {
			alert("В режимі архіву не можна скасовувати дії");
			return;
		}

		try {
			// Отримуємо історію конкретного товару з Redux
			const productHistoryRaw = usedMaterialsHistory[productId] || {};

			// Перетворюємо в масив та сортуємо за часом, щоб знайти останній запис
			const hist = Object.values(productHistoryRaw).sort((a, b) => a.createdAt - b.createdAt);

			const currentTotal = usedMaterials?.[productId] || 0;
			if (hist.length === 0) {
				alert("Історія порожня");
				return;
			}

			const lastEntry = hist[hist.length - 1];
			const rollbackValue = currentTotal - lastEntry.value;

			if (window.confirm(`Відмінити останню дію (+${lastEntry.value})?`)) {
				// Викликаємо екшен додавання з параметром rollbackValue
				// addUsedMaterial сам викличе fetchUsedMaterials всередині себе
				await addUsedMaterial(selectedUser, productId, null, null, rollbackValue);
				console.log("--- [handleUndo] Викликаю оновлення історії після відкату ---");
				// Оскільки ми змінили базу, оновлюємо і всю історію в Redux
				fetchUsedMaterialsHistoryAction(selectedUser);
			}
		} catch (err) {
			console.error(err);
			alert("Помилка при відкаті");
		}
	};

	const handlePrintAllAgreementsReport = () => { // Прибрали async для стабільності window.open
		try {
			const crewId = selectedUser;
			console.log("--- 🚀 START REPORT GENERATION ---");

			if (!crewId) return alert("Будь ласка, виберіть екіпаж");

			// ЗМІНА: Беремо дані з пропсів (локально), а не через прямий запит до Firebase.
			// Це забезпечує роботу в АРХІВІ та миттєве відкриття вікна.
			const userHistory = usedMaterialsHistory || {};

			console.log("Data source (Current State):", userHistory);

			// Перевірка, чи є взагалі якісь дані
			const hasData = Object.keys(userHistory).length > 0;
			if (!hasData) {
				alert(`Для екіпажу №${crewId} записів про списання не знайдено.`);
				return;
			}

			// 2. ПІДГОТОВКА ДАНИХ (Залишено без змін)
			const workerObj = customers.find(c => String(c.id) === String(crewId));
			const crewDisplayName = workerObj ? `${workerObj.name} (${crewId})` : crewId;
			const stockMap = new Map((stock || []).map(s => [Number(s.id), s]));
			const summaryMap = new Map((invoicesSummary || []).map(s => [Number(s.productId), s]));

			const agreementsMap = {};

			// 3. ГРУПУВАННЯ ПО УГОДАХ (Залишено без змін)
			Object.keys(userHistory).forEach(productId => {
				const histRaw = userHistory[productId];
				if (histRaw) {
					const hist = Object.values(histRaw);
					const productFromStock = stockMap.get(Number(productId));
					const userInventory = summaryMap.get(Number(productId));

					const name = productFromStock?.name || userInventory?.name || `Товар #${productId}`;
					const units = productFromStock?.units || userInventory?.units || '';

					hist.forEach(log => {
						const agreement = String(log.agreement || "Без угоди").trim();
						if (!agreementsMap[agreement]) agreementsMap[agreement] = [];

						agreementsMap[agreement].push({
							name,
							quantity: Number(log.value || 0),
							units,
							comment: log.comment || "",
							date: log.createdAt
								? new Date(log.createdAt).toLocaleString("uk-UA", { day: '2-digit', month: '2-digit', year: '2-digit' })
								: "---"
						});
					});
				}
			});

			// 4. ФОРМУВАННЯ HTML (Стилі та структура повністю збережені)
			const currentDate = new Date().toLocaleString('uk-UA');
			const modeLabel = isArchiveMode ? "АРХІВ" : "LIVE";

			let reportHtml = `
            <html>
            <head>
                <title>Звіт по угодах - ${crewDisplayName}</title>
                <style>
                    body { font-family: sans-serif; padding: 20px; color: #333; }
                    .header { text-align: center; border-bottom: 2px solid #444; margin-bottom: 20px; padding-bottom: 10px; }
                    .agreement-section { margin-bottom: 30px; page-break-inside: avoid; }
                    .agreement-title { background: #17a2b8; color: white; padding: 8px 12px; font-weight: bold; border-radius: 4px 4px 0 0; }
                    table { width: 100%; border-collapse: collapse; font-size: 13px; }
                    th, td { border: 1px solid #dee2e6; padding: 8px; text-align: left; }
                    th { background: #f8f9fa; }
                    .no-print { text-align: center; margin: 20px; }
                    @media print { .no-print { display: none; } }
                </style>
            </head>
            <body>
                <div class="header">
                    <h2>📋 Повний звіт списань по угодах</h2>
                    <p><b>Режим:</b> ${modeLabel} | <b>Екіпаж:</b> ${crewDisplayName} | <b>Дата:</b> ${currentDate}</p>
                </div>
        `;

			const sortedAgreements = Object.keys(agreementsMap).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

			sortedAgreements.forEach(agNum => {
				const items = agreementsMap[agNum];
				reportHtml += `
                <div class="agreement-section">
                    <div class="agreement-title">📄 Угода №: ${agNum}</div>
                    <table>
                        <thead>
                            <tr>
                                <th style="width: 15%">Дата</th>
                                <th>Товар</th>
                                <th style="width: 15%; text-align: right;">Кількість</th>
                                <th>Примітка</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${items.map(m => `
                                <tr>
                                    <td>${m.date}</td>
                                    <td>${m.name}</td>
                                    <td style="text-align: right;"><b>${m.quantity}</b> ${m.units}</td>
                                    <td>${m.comment}</td>
                                </tr>
                            `).join('')}
                        </tbody>
                    </table>
                </div>
            `;
			});

			reportHtml += `
                <div class="no-print">
                    <button onclick="window.print()" style="padding: 10px 20px; background: #28a745; color: white; border: none; cursor: pointer;">🖨️ Друкувати</button>
                </div>
            </body>
            </html>
        `;

			const newWindow = window.open("", "_blank", "width=1100,height=850");
			if (newWindow) {
				newWindow.document.write(reportHtml);
				newWindow.document.close();
			}

		} catch (err) {
			console.error("🛑 Error:", err);
			alert("Помилка: " + err.message);
		}
	};

	const handlePrintFullHistoryReport = () => { // Прибрали async
		try {
			const crewId = selectedUser;
			const workerObj = customers.find(c => String(c.id) === String(crewId));
			const crewDisplayName = workerObj ? `${workerObj.name} (${crewId})` : crewId;

			const allHistory = usedMaterialsHistory || {};
			const currentDate = new Date().toLocaleString('uk-UA');

			let reportHtml = `
            <html>
            <head>
                <title>Загальна історія списань</title>
                <style>
                    body { font-family: sans-serif; padding: 20px; line-height: 1.4; }
                    .header { text-align: center; border-bottom: 2px solid #333; margin-bottom: 20px; padding-bottom: 10px; }
                    .product-section { margin-bottom: 40px; page-break-inside: avoid; }
                    .product-title { background: #17a2b8; color: white; padding: 10px; font-weight: bold; margin-bottom: 0; display: flex; justify-content: space-between; }
                    table { width: 100%; border-collapse: collapse; font-size: 13px; margin-top: 0; }
                    th, td { border: 1px solid #ccc; padding: 8px 10px; text-align: left; }
                    th { background: #f2f2f2; font-weight: bold; }
                    .total-row { background: #e9ecef; font-weight: bold; }
                    .no-print { text-align: center; margin: 20px; }
                    @media print { .no-print { display: none; } }
                </style>
            </head>
            <body>
                <div class="header">
                    <h2>📋 Повний звіт історії списань матеріалів</h2>
                    <p><b>Екіпаж:</b> ${crewDisplayName} | <b>Дата:</b> ${currentDate}</p>
                </div>
        `;

			let hasData = false;

			dynamicProductIds.forEach(productId => {
				const histRaw = allHistory[productId];
				if (histRaw) {
					const hist = Object.values(histRaw);
					if (hist.length > 0) {
						hasData = true;
						const productInfo = fullMaterialsList.find(s => Number(s.productId) === Number(productId));
						const productName = productInfo?.name || `Товар #${productId}`;
						const units = productInfo?.units || '';

						const sortedLogs = [...hist].sort((a, b) => a.createdAt - b.createdAt);

						let runningTotal = 0;
						const rowsWithTotal = sortedLogs.map(log => {
							const val = Number(log.value || 0);
							runningTotal += val;
							return {
								...log,
								currentRunningTotal: runningTotal
							};
						}).reverse();

						reportHtml += `
                    <div class="product-section">
                        <div class="product-title">
                            <span>📦 ${productName}</span>
                            <span>Всього списано: ${runningTotal} ${units}</span>
                        </div>
                        <table>
                            <thead>
                                <tr>
                                    <th style="width: 20%">Дата</th>
                                    <th style="width: 15%">Списано</th>
                                    <th style="width: 20%">Загальна кількість</th>
                                    <th style="width: 20%">Угода</th>
                                    <th>Примітка</th>
                                </tr>
                            </thead>
                            <tbody>
                                ${rowsWithTotal.map(log => `
                                    <tr>
                                        <td>${log.createdAt ? new Date(log.createdAt).toLocaleString("uk-UA") : "---"}</td>
                                        <td><b>${log.value}</b> ${units}</td>
                                        <td style="color: #2c3e50; font-weight: bold;">${log.currentRunningTotal} ${units}</td>
                                        <td>${log.agreement || "—"}</td>
                                        <td>${log.comment || ""}</td>
                                    </tr>
                                `).join('')}
                                <tr class="total-row">
                                    <td colspan="2" style="text-align: right;">ПІДСУМОК:</td>
                                    <td colspan="3">${runningTotal} ${units}</td>
                                </tr>
                            </tbody>
                        </table>
                    </div>
                `;
					}
				}
			});

			if (!hasData) {
				reportHtml += "<p style='text-align:center;'>Історія списань порожня.</p>";
			}

			reportHtml += `
                <div class="no-print">
                    <button onclick="window.print()" style="padding: 12px 24px; background: #28a745; color: white; border: none; border-radius: 4px; cursor: pointer; font-size: 16px; font-weight: bold;">🖨️ Роздрукувати повний звіт</button>
                </div>
            </body>
            </html>
        `;

			const newWindow = window.open("", "_blank", "width=1000,height=800");
			if (newWindow) {
				newWindow.document.write(reportHtml);
				newWindow.document.close();
			}
		} catch (err) {
			console.error(err);
			alert("Помилка при формуванні звіту.");
		}
	};

	// --- ФУНКЦІЯ ПЕРЕРАХУНКУ ЧЕРЕЗ createdAt --- Вона не містить запитів до БД, лише чиста логіка формування сум.
	const recalculateWithTime = (dataArray) => {
		console.log("%c [CALC] Початок перерахунку сум...", "color: #007bff; font-weight: bold;");

		// 1. Сортуємо від найстаріших до найновіших
		const sorted = [...dataArray].sort((a, b) => a.createdAt - b.createdAt);

		let runningSum = 0;
		const withSums = sorted.map(item => {
			runningSum += Number(item.value || 0);
			return {
				...item,
				cumulativeSum: runningSum // Це наше нове "currentValue"
			};
		});

		console.log("Результат розрахунку (від старих до нових):", withSums);
		// 2. Повертаємо реверсом (нові зверху) для відображення в модалці
		return withSums.reverse();
	};

	// --- РЕДАГУВАННЯ --- Ця функція тепер оновлює всю гілку історії цього товару, щоб підтягнути всі currentValue.
	const saveEdit = async (logId) => {
		const inputElement = document.getElementById(`edit-val-${logId}`);
		const agreementElement = document.getElementById(`edit-agrm-${logId}`); // Отримуємо елемент угоди
		// добавити: знаходимо інпут коментаря за ID
		const commentElement = document.getElementById(`edit-comment-${logId}`);

		if (!inputElement || !agreementElement) return;

		const newValue = Number(inputElement.value);
		const newAgreement = agreementElement.value; // Зчитуємо текст угоди
		// добавити: зчитуємо значення коментаря
		const newComment = commentElement ? commentElement.value : "";

		try {
			// 1. Оновлюємо масив даних, додаючи нову угоду до потрібного рядка
			const updatedRaw = historyModal.data.map(item =>
				// добавити: додаємо comment та agreement в об'єкт масиву
				item.id === logId ? { ...item, value: newValue, agreement: newAgreement, comment: newComment } : item
			);

			// Перераховуємо сумарні значення (cumulativeSum)
			const finalData = recalculateWithTime(updatedRaw);

			// 2. Підготовка оновлень для Firebase
			const updates = {};
			finalData.forEach(item => {
				const basePath = `usedMaterialsHistory/${selectedUser}/${historyModal.productId}/${item.id}`;
				updates[`${basePath}/value`] = item.value;
				updates[`${basePath}/currentValue`] = item.cumulativeSum;

				// Оновлюємо поле agreement в базі тільки для того запису, який редагували
				if (item.id === logId) {
					updates[`${basePath}/agreement`] = newAgreement;
					updates[`${basePath}/comment`] = newComment;
				}
			});

			// Оновлюємо загальний залишок у головній гілці
			const finalTotal = finalData.length > 0 ? finalData[0].cumulativeSum : 0;
			updates[`usedMaterials/${selectedUser}/${historyModal.productId}`] = finalTotal;

			// 3. Запис у Firebase
			await firebase.database().ref().update(updates);

			// 4. Оновлення Redux локально
			dispatch(updateUsedMaterialLocal(selectedUser, historyModal.productId, finalTotal));
			fetchUsedMaterialsHistoryAction(selectedUser);
			// 5. Закриття режиму редагування в модалці
			setHistoryModal(prev => ({ ...prev, data: finalData }));
			setEditingEntryId(null);

			console.log("%c [SUCCESS] Угода та значення оновлені", "color: #28a745;");
		} catch (e) {
			console.error("Помилка при збереженні:", e);
			alert("Не вдалося зберегти зміни");
		}
	};

	//Допоміжна функція для друку (щоб не дублювати HTML-код)

	const renderPrintWindow = (title, tableRows, date) => {
		const newWindow = window.open("", "_blank", "width=800,height=600");
		if (!newWindow) return;
		newWindow.document.write(`
        <html>
            <head>
                <title>${title}</title>
                <style>
                    body { font-family: sans-serif; padding: 20px; }
                    .header-info { display: flex; justify-content: space-between; border-bottom: 2px solid #333; margin-bottom: 20px; }
                    table { width: 100%; border-collapse: collapse; }
                    th, td { border: 1px solid #999; padding: 10px; text-align: left; }
                    th { background-color: #f2f2f2; }
                    .footer-date { margin-top: 15px; font-size: 12px; text-align: right; }
                    @media print { .no-print { display: none; } }
                </style>
            </head>
            <body>
                <div class="header-info"><h2>${title}</h2><span>${date}</span></div>
                <table>
                    <thead><tr><th>Назва товару</th><th style="text-align: right;">Кількість</th></tr></thead>
                    <tbody>${tableRows}</tbody>
                </table>
                <p class="footer-date">Сформовано: ${date}</p>
                <div class="no-print" style="text-align: center; margin-top: 20px;">
                    <button onclick="window.print()" style="padding: 10px 20px; background: #fb8c00; color: white; border: none; cursor: pointer;">Друк</button>
                </div>
            </body>
        </html>
    `);
		newWindow.document.close();
	};

	//Функції для "Використані матеріали" (usedMaterials)

	const handleExportUsedMaterialsToCSV = (usedMaterials, stock, userName) => {
		const entries = Object.entries(usedMaterials || {}).filter(([_, qty]) => qty > 0);

		if (entries.length === 0) {
			alert("Немає даних для експорту");
			return;
		}

		const header = ["Товар", "Використано", "Одиниці"].join(";");
		const rows = entries.map(([id, qty]) => {
			const product = stock.find(p => String(p.id) === String(id));
			const name = product ? product.name.replace(/"/g, '""') : `ID ${id}`;
			const units = product?.units || "";
			return `"${name}";"${qty}";"${units}"`;
		});

		const csvContent = [header, ...rows].join("\n");
		const blob = new Blob(["\ufeff", csvContent], { type: 'text/csv;charset=utf-8;' });
		const link = document.createElement("a");
		// ФОРМУЄМО НАЗВУ ФАЙЛУ З ІМ'ЯМ
		const safeName = (userName || "Report").replace(/\s+/g, '_'); // Замінюємо пробіли на підкреслення
		const dateStr = new Date().toLocaleDateString('uk-UA').replace(/\//g, '.');
		link.setAttribute("href", URL.createObjectURL(blob));
		// Тепер назва буде: UsedMaterials_userName_xx.xx.xxxx.csv
		link.setAttribute("download", `UsedMaterials_${safeName}_${dateStr}.csv`);
		link.click();
	};

	const handlePrintUsedMaterials = (usedMaterials, stock, userName) => {
		const currentDate = new Date().toLocaleString('uk-UA');

		// Перетворюємо об'єкт {103: 817, ...} у масив рядків таблиці
		const tableRowsHtml = Object.entries(usedMaterials || {})
			.filter(([_, qty]) => qty > 0) // Ігноруємо нулі (як ID 108)
			.map(([id, qty]) => {
				// Шукаємо товар у стоці за ID
				const product = stock.find(p => String(p.id) === String(id));
				const name = product ? product.name : `Товар ID: ${id}`;
				const units = product?.units || "";

				return `
                <tr>
                    <td>${name}</td>
                    <td style="text-align: right;">${qty} ${units}</td>
                </tr>
            `;
			}).join('');

		if (!tableRowsHtml) {
			alert("Немає даних для друку");
			return;
		}

		renderPrintWindow(`Використані матеріали: ${userName}`, tableRowsHtml, currentDate);
	};

	// --- ВИДАЛЕННЯ --- Тут та сама логіка: видаляємо один вузол, але перераховуємо суми в усіх інших.
	const deleteHistoryItem = async (log) => {
		const formattedDate = new Date(log.createdAt).toLocaleString('uk-UA');
		if (!window.confirm(`Видалити цей запис від ${formattedDate}?`)) return;

		const logId = log.id;
		const productId = historyModal.productId;

		try {
			// 1. Видаляємо запис у Firebase
			await firebase.database()
				.ref(`usedMaterialsHistory/${selectedUser}/${productId}/${logId}`)
				.remove();

			// 2. Локальний фільтр
			const updatedRaw = (historyModal.data || []).filter(item => item.id !== logId);

			let finalTotal = 0;
			const updates = {};

			if (updatedRaw.length > 0) {
				// Безпечний перерахунок
				const finalData = recalculateWithTime(updatedRaw) || [];

				// Беремо суму з останнього розрахунку
				finalTotal = finalData[0]?.cumulativeSum || 0;

				finalData.forEach(item => {
					if (item.id) {
						updates[`usedMaterialsHistory/${selectedUser}/${productId}/${item.id}/currentValue`] = item.cumulativeSum;
					}
				});
			}

			// Оновлюємо головний баланс
			updates[`usedMaterials/${selectedUser}/${productId}`] = finalTotal;

			// 3. Масове оновлення в базі
			await firebase.database().ref().update(updates);

			// 4. ОНОВЛЕННЯ REDUX (робимо через try/catch, щоб не покласти всю функцію)
			try {
				dispatch(updateUsedMaterialLocal(selectedUser, productId, finalTotal));
				// Викликаємо без await, якщо екшен нестабільний, або переконайтеся, що він повертає Promise
				await dispatch(fetchUsedMaterialsHistoryAction(selectedUser));
			} catch (reduxError) {
				console.warn("Помилка оновлення Redux, але база оновлена:", reduxError);
			}

			// 5. ОНОВЛЕННЯ СТЕЙТУ МОДАЛКИ (останній крок)
			const finalDisplayData = updatedRaw.length > 0 ? (recalculateWithTime(updatedRaw) || []) : [];

			setHistoryModal(prev => ({
				...prev,
				data: finalDisplayData
			}));

			console.log("%c [SUCCESS] Запис видалено успішно", "color: green; font-weight: bold;");

		} catch (e) {
			// Якщо ми тут, значить щось реально пішло не так
			console.error("Критична помилка функції deleteHistoryItem:", e);
			// Не виводьте alert, якщо помилка дріб'язкова, або залиште для відладки
			alert(`Помилка: ${e.message}`);
		}
	};

	// Всередині UsedMaterialsTable
	useEffect(() => {
		// Як тільки таблиця з'явилася (mount) після зміни ключа - фокусуємося
		inputRef.current?.focus();
	}, []); // Порожній масив означає "виконати один раз при створенні"

	// 1. Знаходимо ім'я клієнта (працівника) за його ID
	const selectedCustomerObj = customers?.find(c => String(c.id) === String(selectedUser));
	const finalName = selectedCustomerObj ? selectedCustomerObj.name : "Report";
	const isAdmin = isAdminUsedMaterials || isAdminFullAccess;
	return (
		<div className={classes.usedMaterialsSection} style={{ marginTop: '40px', borderTop: '5px solid #17a2b8', paddingTop: '20px' }}>
			<div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
				<h3 className={classes.sectionTitle}>
					🛠 Використані матеріали {finalName}
					{archiveStatus}
				</h3>

				{/* Кнопка видима тільки якщо адмін має повний доступ */}
				{isAdminFullAccess && (
					<div style={{
						display: 'flex',
						flexDirection: 'column',
						gap: '8px',          // Відступ між кнопками
						alignItems: 'flex-start', // Вирівнювання по лівому краю (щоб кнопки не розтягувалися на всю ширину)
						marginBottom: '15px'
					}}>
						{/* КНОПКА ТОВАРІВ */}
						<button
							disabled={isArchiveMode}
							onClick={() => {
								setIsEditingIds(!isEditingIds);
								setNewIdsString(dynamicProductIds.join(', '));
							}}
							style={{
								fontSize: '12px',
								padding: '5px 10px',
								cursor: isArchiveMode ? 'not-allowed' : 'pointer',
								background: isArchiveMode ? '#6c757d' : '#28a745',
								opacity: isArchiveMode ? 0.6 : 1,
								border: 'none',
								color: 'white',
								borderRadius: '4px',
								width: 'fit-content' // Кнопка буде шириною по тексту
							}}
						>
							{isArchiveMode
								? "🔒 Налаштування недоступні (Архів)"
								: (isEditingIds ? "✖ Закрити налаштування" : "⚙ Налаштувати список ID Товарів")}
						</button>

						{/* КНОПКА КЛІЄНТІВ */}
						<button
							disabled={isArchiveMode}
							onClick={() => {
								setIsEditingUserIds(!isEditingUserIds);
								setNewUserIdsString(dynamicUserIds.join(', '));
							}}
							style={{
								fontSize: '12px',
								padding: '5px 10px',
								// ТУТ Я ПРИБРАВ marginLeft: '10px', бо вони тепер одна під одною
								cursor: isArchiveMode ? 'not-allowed' : 'pointer',
								background: isArchiveMode ? '#6c757d' : '#007bff',
								opacity: isArchiveMode ? 0.6 : 1,
								border: 'none',
								color: 'white',
								borderRadius: '4px',
								width: 'fit-content'
							}}
						>
							{isArchiveMode
								? "🔒 Клієнти недоступні (Архів)"
								: (isEditingUserIds ? "✖ Закрити налаштування клієнтів" : "👤 Налаштувати список ID Клієнтів")}
						</button>
					</div>
				)}


			</div>

			{/* Блок редагування */}
			{isEditingIds && !isArchiveMode && ( // Додаткова перевірка !isArchiveMode для безпеки
				<div style={{ marginBottom: '15px', padding: '15px', background: '#fff3cd', border: '1px solid #ffeeba', borderRadius: '8px' }}>
					<p style={{ margin: '0 0 10px 0', fontSize: '14px', fontWeight: 'bold' }}>🔧 Редагування списку ID товарів (через кому):</p>
					<textarea
						value={newIdsString}
						onChange={(e) => setNewIdsString(e.target.value)}
						style={{ width: '100%', minHeight: '60px', padding: '10px', borderRadius: '4px', border: '1px solid #ccc' }}
					/>
					<button
						onClick={handleSaveIds}
						className={classes.btnAdd}
						style={{ marginTop: '10px', width: 'auto', background: '#28a745', borderColor: '#28a745' }}
					>
						💾 Зберегти зміни в Firebase
					</button>
				</div>
			)}

			{/* Блок редагування Клієнтів */}
			{isEditingUserIds && !isArchiveMode && (
				<div style={{ marginBottom: '15px', marginTop: '10px', padding: '15px', background: '#e7f3ff', border: '1px solid #b8daff', borderRadius: '8px' }}>
					<p style={{ margin: '0 0 10px 0', fontSize: '14px', fontWeight: 'bold' }}>👤 Редагування списку ID клієнтів (через кому):</p>
					<textarea
						value={newUserIdsString}
						onChange={(e) => setNewUserIdsString(e.target.value)}
						style={{ width: '100%', minHeight: '60px', padding: '10px', borderRadius: '4px', border: '1px solid #ccc' }}
						placeholder="Наприклад: 7, 128, 129..."
					/>
					<button
						onClick={handleSaveUserIds}
						className={classes.btnAdd}
						style={{ marginTop: '10px', width: 'auto', background: '#007bff', borderColor: '#007bff' }}
					>
						💾 Зберегти список клієнтів
					</button>
				</div>
			)}

			<div className={classes.ga_wrapper}>
				<datalist id="common-agreement-list">
					{(objectAgreements || []).map((objName) => (
						<option key={objName} value={objName} />
					))}
				</datalist>

				<div className={classes.ga_userHeaderBlock}>
					<div className={classes.ga_nameDisplay}>
						👤 Працюємо з: <strong>{displayUserName}</strong>
					</div>
					<div className={classes.ga_inputGroup}>
						<label style={{ fontWeight: 'bold', color: '#2d3748' }}>📄 Загальна угода:</label>
						<input
							ref={inputRef}
							type="text"
							list="common-agreement-list"
							placeholder="Номер для всіх товарів..."
							value={commonAgreement}
							onChange={(e) => setCommonAgreement(e.target.value)}
							className={classes.ga_inputField}
						/>
					</div>
				</div>

				<div className={classes.ga_searchBlock}>
					<label style={{ color: '#2d3748' }}>
						<strong style={{ fontWeight: 'bold' }}>🔍 Перевірка угоди</strong> (можна через кому декілька угод. Наприклад:{' '}
						<span style={{ color: '#e53e3e', fontWeight: 'bold' }}>123456, 345678</span>):
					</label>
					<div className={classes.ga_searchRow}>
						<input
							type="text"
							list="common-agreement-list"
							placeholder="Введіть № угоди..."
							value={searchAgreement}
							onChange={(e) => setSearchAgreement(e.target.value)}
							className={classes.ga_inputField}
							style={{ flex: '2' }}
						/>
						<button
							onClick={handleQuickCheckAgreement}
							disabled={isLoadingAllArchives}
							type="button"
							className={`${classes.ga_btnBase} ${classes.ga_btnCheck}`}
							style={{ flexShrink: 0 }}
						>
							Перевірка угоди
						</button>
						<button
							onClick={handleSearchByAgreement}
							disabled={isLoadingAllArchives}
							type="button"
							className={`${classes.ga_btnBase} ${classes.ga_btnSearch}`}
							style={{ flexShrink: 0 }}
						>
							{isLoadingAllArchives ? "⏳ Завантаження архівів..." : "Знайти товари"}
						</button>
					</div>
					<label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', marginTop: '8px', fontSize: '13px', cursor: 'pointer', color: '#4a5568' }}>
						<input
							type="checkbox"
							checked={!!isSearchAllArchives}
							onChange={(e) => setIsSearchAllArchives?.(e.target.checked)}
						/>
						<span>Шукати і в поточних даних, і по всіх архівах (завантажується один раз за сесію)</span>
					</label>
				</div>

				{/* НОВИЙ БЛОК ДОДАВАННЯ ОБ'ЄКТА (можна обмежити через {isAdmin && (...)}, якщо треба тільки для адмінів) */}
				{isAdmin && (
					<div className={classes.ga_searchBlock}>
						<label style={{ fontWeight: 'bold', color: '#2d3748' }}>🏗️ Новий об'єкт:</label>
						<div className={classes.ga_searchRow}>
							<input
								type="text"
								placeholder="Напр.: Кульпарківська 93..."
								value={newObjectName}
								onChange={(e) => setNewObjectName(e.target.value)}
								onKeyDown={(e) => {
									if (e.key === 'Enter') {
										e.preventDefault();
										handleAddObjectAgreement();
									}
								}}
								disabled={isArchiveMode}
								className={classes.ga_inputField}
								style={{ flex: '2' }}
							/>
							<button
								type="button"
								disabled={isArchiveMode}
								onClick={handleAddObjectAgreement}
								className={`${classes.ga_btnBase} ${classes.ga_btnGreen}`}
							>
								+ Додати об'єкт
							</button>
						</div>
					</div>
				)}

				{isAdmin && (
					<div className={classes.ga_rowLayout}>
						<button
							type="button"
							onClick={() => setAgreementsModalOpen(true)}
							className={`${classes.ga_btnBase} ${classes.ga_btnGrey}`}
						>
							🏗️ Керування списком об'єктів ({(objectAgreements || []).length})
						</button>
					</div>
				)}

				<div className={classes.ga_rowLayout}>
					<button
						onClick={() => {
							console.log("DEBUG: Звіт по всіх угодах для:", finalName);
							handlePrintAllAgreementsReport();
						}}
						className={`${classes.ga_btnBase} ${classes.ga_btnGrey}`}
					>
						📋 Звіт по всіх угодах {finalName}
					</button>

					<button
						onClick={() => {
							console.log("DEBUG: Звіт по історії для:", finalName);
							handlePrintFullHistoryReport();
						}}
						className={`${classes.ga_btnBase} ${classes.ga_btnInfo}`}
					>
						📜 Звіт по всій історії списань {finalName}
					</button>
				</div>


				<div className={classes.ga_rowLayout}>
					<button className={`${classes.ga_btnBase} ${classes.ga_btnBlue}`} onClick={(e) => { e.stopPropagation(); handlePrintUsedMaterials(usedMaterials, stock, finalName); }}>
						🖨️ Показати Використані матеріали ${finalName}
					</button>
					<button className={`${classes.ga_btnBase} ${classes.ga_btnGreen}`} onClick={(e) => { e.stopPropagation(); handleExportUsedMaterialsToCSV(usedMaterials, stock, finalName); }}>
						📥 Експорт Excel (CSV) Використані матеріали ${finalName}
					</button>
				</div>

				<button className={classes.ga_btnToggle} onClick={onToggle}>
					<span>
						{isVisible
							? `▲ Згорнути таблицю Використані матеріали ${finalName}`
							: `▼ Розгорнути таблицю Використані матеріали ${finalName}`
						}
					</span>
					<span>{isVisible ? '▲' : '▼'}</span>
				</button>
			</div>



			{isVisible && (
				<>
					{isAdmin && (
						<label
							style={{
								display: 'inline-flex',
								alignItems: 'center',
								gap: '8px',
								margin: '10px 0',
								padding: '8px 12px',
								background: showAllProducts ? '#fff3cd' : '#f8f9fa',
								border: '1px solid #ced4da',
								borderRadius: '6px',
								fontSize: '13px',
								fontWeight: '600',
								cursor: 'pointer',
								color: '#2d3748'
							}}
						>
							<input
								type="checkbox"
								checked={showAllProducts}
								onChange={(e) => setShowAllProducts(e.target.checked)}
							/>
							<span>
								<span style={{ color: '#0f766e', fontWeight: '700' }}>Показати всі товари зі складу</span>{' '}
								<span style={{ color: '#64748b', fontWeight: '500' }}>(не лише зі списку </span>
								<span
									style={{
										color: '#b45309',
										backgroundColor: '#fef3c7',
										padding: '1px 5px',
										borderRadius: '4px',
										fontWeight: '700'
									}}
								>
									dynamicProductIds
								</span>
								<span style={{ color: '#64748b', fontWeight: '500' }}>)</span>
							</span>
						</label>
					)}

					<table className={`${classes.table} ${classes.usedMaterials}`}>
						<thead>
							<tr className={classes.desktopHeader}>
								<th style={{ width: "35%", textAlign: "left" }}>Товар</th>
								<th style={{ width: "65%", textAlign: "center" }}>Управління</th>
							</tr>
						</thead>
						<tbody>
							{fullMaterialsList
								.slice()
								.sort((a, b) => a.name.localeCompare(b.name))
								.filter((item) => {

									if (isAdmin) return true; // Адмін бачить все

									const startLimit = remainingMaterialsStart?.[item.productId] ?? 0;
									const valueInRedux = usedMaterials?.[item.productId] ?? 0;
									const summaryItem = combinedSummary?.find(s => s.productId === item.productId);
									const returned = summaryItem?.returned || 0;
									const remains = summaryItem?.remains || 0;

									// Перевіряємо, чи є хоча б одне ненульове значення
									return (
										startLimit !== 0 ||
										item.totalQuantity !== 0 ||
										valueInRedux !== 0 ||
										returned !== 0 ||
										remains !== 0
									);
								})
								.map((item) => {
									const { productId, name, name_short, totalQuantity, units, imageUrl } = item;
									const productUrl = `/product/${productId}`;
									const numericProductId = Number(productId);
									const isInDynamicList = (dynamicProductIds || []).some(
										(id) => Number(id) === numericProductId
									);
									const isSavingToggle = Boolean(savingProductIds[numericProductId]);
									// Отримуємо залишок на початок для конкретного ID товару
									const startLimit = remainingMaterialsStart?.[productId] ?? 0;
									const valueInRedux = usedMaterials?.[productId] ?? 0;
									const summaryItem = combinedSummary?.find(s => s.productId === productId);
									const returned = summaryItem?.returned || 0;
									// Безпечніший варіант
									const remains = (summaryItem?.remains ?? 0) + startLimit - valueInRedux;

									const badgeBoxStyle = {
										display: 'flex',
										flexDirection: 'column',
										alignItems: 'center',
										gap: '2px',
										flex: '1',
										minWidth: '65px'
									};

									const badgeBaseStyle = {
										display: 'inline-flex',
										alignItems: 'center',
										justifyContent: 'center',
										width: '100%',
										height: '28px',
										borderRadius: '6px',
										fontSize: '13px',
										fontWeight: 'bold',
										backgroundColor: '#f8f9fa',
										color: '#2c3e50',
										border: '1px solid #dee2e6'
									};

									return (
										<tr key={productId} className={`${classes.productRow} ${isAdmin ? classes.isAdminRow : classes.isUserRow}`} >
											{/* КОЛОНКА 1: НАЗВА */}
											{/* КОЛОНКА 1: НАЗВА */}
											<td className={classes.nameColumn} style={{ paddingLeft: isAdmin && showAllProducts ? '8px' : undefined }}>
												<div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
													{isAdmin && showAllProducts && (
														<label
															title={
																isArchiveMode
																	? 'У режимі архіву редагування недоступне'
																	: isInDynamicList
																		? 'Прибрати товар зі списку dynamicProductIds'
																		: 'Додати товар у список dynamicProductIds'
															}
															style={{
																display: 'inline-flex',
																alignItems: 'center',
																justifyContent: 'center',
																width: '20px',
																height: '20px',
																flexShrink: 0,
																margin: 0,
																cursor: isArchiveMode || isSavingToggle ? 'not-allowed' : 'pointer',
																opacity: isSavingToggle ? 0.5 : 1
															}}
														>
															<input
																type="checkbox"
																checked={isInDynamicList}
																disabled={isArchiveMode || isSavingToggle}
																onChange={(e) => handleToggleProductInDynamicList(productId, e.target.checked)}
																style={{
																	margin: 0,
																	width: '16px',
																	height: '16px',
																	accentColor: '#198754',
																	cursor: 'inherit'
																}}
															/>
														</label>
													)}

													{/* Фіксована колонка під картинку, щоб усі рядки вирівнювалися по вертикалі */}
													<div
														style={{
															width: '34px',
															height: '34px',
															flexShrink: 0,
															display: 'flex',
															alignItems: 'center',
															justifyContent: 'center'
														}}
													>
														{imageUrl ? (
															<a href={productUrl} title={`Відкрити ${name}`} style={{ display: 'block' }}>
																<img
																	src={imageUrl}
																	alt={name}
																	loading="lazy"
																	style={{
																		width: '34px',
																		height: '34px',
																		objectFit: 'contain',
																		borderRadius: '4px',
																		border: '1px solid #dee2e6',
																		backgroundColor: '#fff',
																		padding: '2px',
																		display: 'block'
																	}}
																	onError={(e) => {
																		e.currentTarget.style.display = 'none';
																	}}
																/>
															</a>
														) : null}
													</div>

													<div style={{ minWidth: 0 }}>
														<a
															href={productUrl}
															style={{
																fontWeight: '600',
																fontSize: '14px',
																color: '#0b5ed7',
																textDecoration: 'underline',
																wordBreak: 'break-word'
															}}
														>
															{name}
														</a>
														<div style={{ fontSize: '10px', color: '#999' }}>ID: {productId}</div>
													</div>
												</div>

												<div style={{ fontSize: '10px', color: '#999', marginTop: '2px' }}>
													Short:{' '}
													{editingShortId === productId ? (
														<input
															type="text"
															value={editShortValue}
															onChange={(e) => setEditShortValue(e.target.value)}
															onBlur={() => handleSaveShortName(productId)}
															onKeyDown={(e) => {
																if (e.key === 'Enter') {
																	e.preventDefault();
																	e.target.blur();
																}
																if (e.key === 'Escape') {
																	e.preventDefault();
																	setEditingShortId(null);
																}
															}}
															autoFocus
															style={{
																fontSize: '11px',
																padding: '1px 4px',
																border: '1px solid #007bff',
																borderRadius: '3px',
																outline: 'none',
																width: '90px'
															}}
														/>
													) : (
														<span
															onClick={() => {
																setEditingShortId(productId);
																setEditShortValue(name_short || '');
															}}
															title="Клацніть, щоб змінити"
															style={{
																cursor: 'pointer',
																textDecoration: 'underline dotted',
																color: name_short ? '#333' : '#aaa'
															}}
														>
															{name_short || '—'}
														</span>
													)}
												</div>
											</td>

											{/* КОЛОНКА 2: УПРАВЛІННЯ ТА ПОКАЗНИКИ */}
											<td className={classes.controlColumn}>
												<div className={classes.usedWrapperOuter}>

													{/* СІТКА ПОКАЗНИКІВ */}
													<div className={classes.statsGrid}>
														<div className={classes.statsRow}>
															<div style={badgeBoxStyle}>
																<span style={{ fontSize: '9px', fontWeight: '700', color: '#95a5a6' }}>НА ПОЧАТОК</span>
																<span style={{ ...badgeBaseStyle, backgroundColor: '#f4f6f7', color: '#7f8c8d' }}>
																	{startLimit}
																</span>
															</div>
														</div>
														<div className={classes.statsRow}>
															<div style={badgeBoxStyle}>
																<span style={{ fontSize: '9px', fontWeight: '700', color: '#95a5a6' }}>ВЗЯТО</span>
																<span style={{ ...badgeBaseStyle, backgroundColor: '#eef6fc', color: '#2980b9', borderColor: '#bcdff1' }}>
																	{totalQuantity}
																</span>
															</div>
															<div style={badgeBoxStyle}>
																<span style={{ fontSize: '9px', fontWeight: '700', color: '#95a5a6' }}>ПОВЕРНЕНО</span>
																<span style={{ ...badgeBaseStyle, color: '#e74c3c', fontWeight: 'bold' }}>
																	{/* Додаємо мінус тільки якщо число більше 0 */}
																	{returned > 0 ? `-${returned}` : returned}
																</span>
															</div>
														</div>
														<div className={classes.statsRow}>
															<div style={badgeBoxStyle}>
																<span style={{ fontSize: '9px', fontWeight: '700', color: '#95a5a6' }}>ЗАЛИШОК</span>
																<span style={{
																	...badgeBaseStyle,
																	backgroundColor: remains < 0 ? '#fdedec' : (remains === 0 ? '#eafaf1' : '#fef5e7'),
																	color: remains < 0 ? '#e74c3c' : (remains === 0 ? '#27ae60' : '#d35400'),
																	border: `1px solid ${remains < 0 ? '#f5b7b1' : (remains === 0 ? '#2ecc71' : '#f8c471')
																		}`
																}}>
																	{remains}
																</span>
															</div>
															<div style={badgeBoxStyle}>
																<span style={{ fontSize: '9px', fontWeight: '700', color: '#95a5a6' }}>СПИСАНО</span>
																<span className={classes.totalBadge} style={{ margin: 0, width: '100%', height: '28px' }}>
																	{valueInRedux}
																</span>
															</div>
														</div>
														{!isAdmin && (
															<div className={classes.statsRow}>
																<div className={classes.buttonGroupRow}>
																	<button className={classes.btnHistory} style={{ height: '40px' }} onClick={() => handleHistory(productId)}>📜</button>
																</div>
															</div>
														)}
													</div>

													{/* БЛОК КНОПОК ТА ІНПУТІВ */}
													{isAdmin && (
														<div className={classes.adminActions}>
															<input
																type="number"
																placeholder={`К-сть (${units})`}
																className={classes.inputSmall}
																style={{ height: '40px' }} // Висота для мобілки
																value={inputValues[productId] ?? ""}
																onChange={e => setInputValues(prev => ({ ...prev, [productId]: e.target.value }))}
															/>
															{/* ЗАМІНЕНИЙ ІНПУТ УГОДИ + СПИСОК ОБ'ЄКТІВ */}
															<datalist id={`agreement-list-${productId}`}>
																{(objectAgreements || []).map((objName) => (
																	<option key={objName} value={objName} />
																))}
															</datalist>
															<input
																type="text"
																list={`agreement-list-${productId}`}
																placeholder={commonAgreement || "Угода №"}
																className={classes.inputAgreement}
																style={{ height: '40px' }}
																value={agreementValues[productId] ?? ""}
																onChange={e => setAgreementValues(prev => ({ ...prev, [productId]: e.target.value }))}
															/>

															{/* НОВИЙ ІНПУТ КОМЕНТАР */}
															<input
																type="text"
																placeholder="Коментар..."
																className={classes.inputComment}
																style={{ height: '40px' }}
																value={commentValues?.[productId] ?? ""}
																onChange={e => setCommentValues(prev => ({ ...prev, [productId]: e.target.value }))}
															/>

															<button
																disabled={isArchiveMode}
																className={classes.btnAdd}
																style={{ height: '45px', fontSize: '24px' }}
																onClick={() => handleAddMaterial(productId)}
															>
																+
															</button>

															<div className={classes.buttonGroupRow}>
																<button className={classes.btnUndo} style={{ height: '40px' }} onClick={() => handleUndo(productId)}>↩</button>
																<button className={classes.btnHistory} style={{ height: '40px' }} onClick={() => handleHistory(productId)}>📜</button>
															</div>
														</div>
													)}
												</div>
											</td>
										</tr>
									);
								})}
						</tbody>
					</table>
				</>
			)}



			{/* МОДАЛКА ІСТОРІЇ */}
			{historyModal.isOpen && (
				<div style={{
					position: 'fixed', top: 0, left: 0, width: '100%', height: '100%',
					background: 'rgba(0,0,0,0.8)', zIndex: 2000, display: 'flex', justifyContent: 'center', alignItems: 'center',
					backdropFilter: 'blur(5px)'
				}}>
					<div className={classes.modalContentCustom}> {/* Використовуємо клас для падінгів */}
						<div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '15px', borderBottom: '2px solid #17a2b8', paddingBottom: '10px' }}>
							<h3 className={classes.modalTitle} style={{ margin: 0, color: '#17a2b8' }}>
								📜 Редагування історії: {stock.find(m => m.id === historyModal.productId)?.name}
							</h3>
							<button
								onClick={() => { setHistoryModal({ ...historyModal, isOpen: false }); setEditingEntryId(null); }}
								style={{ background: 'none', border: 'none', fontSize: '24px', cursor: 'pointer', color: '#888' }}
							>✕</button>
						</div>

						{/* ОБГОРТКА ДЛЯ СКРОЛУ */}
						<div className={classes.historyTableContainer}>
							<table className={classes.invoiceTable} style={{ width: '100%', borderCollapse: 'collapse' }}>
								<thead>
									<tr style={{ background: '#f8f9fa' }}>
										<th style={{ padding: '12px', textAlign: 'left' }}>Дата</th>
										<th style={{ padding: '12px', textAlign: 'center' }}>Кількість</th>
										<th style={{ padding: '12px', textAlign: 'center', color: '#007bff' }}>Сумарно</th>
										<th style={{ padding: '12px', textAlign: 'left' }}>Угода</th>
										<th style={{ padding: '12px', textAlign: 'left' }}>Коментар</th>
										<th style={{ padding: '12px', textAlign: 'center' }}>Дії</th>
									</tr>
								</thead>
								<tbody>
									{historyModal.data.map((log) => (
										<tr key={log.id} style={{ borderBottom: '1px solid #eee' }}>
											{/* Атрибут data-label відповідає за текст зліва на мобілці */}
											<td data-label="Дата" style={{ padding: '10px', fontSize: '14px', whiteSpace: 'nowrap' }}>
												{new Date(log.createdAt).toLocaleString('uk-UA')}
											</td>

											<td data-label="Кількість" style={{ padding: '10px', textAlign: 'center' }}>
												{editingEntryId === log.id ? (
													<input
														type="number"
														id={`edit-val-${log.id}`}
														defaultValue={log.value}
														style={{ width: '70px', padding: '4px', border: '1px solid #17a2b8', borderRadius: '4px' }}
														autoFocus
													/>
												) : (
													<strong style={{ color: '#28a745' }}>{log.value}</strong>
												)}
											</td>

											<td data-label="Сумарно" style={{ padding: '10px', textAlign: 'center', fontWeight: 'bold', backgroundColor: '#f0f7ff' }}>
												{log.cumulativeSum}
											</td>

											<td data-label="Угода" style={{ padding: '10px', color: '#666', fontSize: '13px' }}>
												{editingEntryId === log.id ? (
													<input
														type="text"
														id={`edit-agrm-${log.id}`}
														defaultValue={log.agreement || ''}
														placeholder="Номер угоди..."
														style={{
															width: '100px',
															padding: '4px',
															border: '1px solid #17a2b8',
															borderRadius: '4px',
															fontSize: '12px'
														}}
													/>
												) : (
													log.agreement || '—'
												)}
											</td>

											<td data-label="Коментар" style={{ padding: '10px', color: '#666', fontSize: '13px' }}>
												{editingEntryId === log.id ? (
													<input
														id={`edit-comment-${log.id}`}
														type="text"
														defaultValue={log.comment || ''}
														placeholder="Коментар..."
														style={{
															width: '100px',
															padding: '4px',
															border: '1px solid #17a2b8', // Виправити: додаємо фірмовий синій колір
															borderRadius: '4px',         // Виправити: робимо заокруглення
															fontSize: '12px',            // Виправити: вирівнюємо розмір шрифту
															outline: 'none'              // Щоб при натисканні не з'являлася чорна рамка
														}}
													/>
												) : (
													log.comment || '—'
												)}
											</td>

											<td data-label="Дії" className={classes.actionsCell}>
												{editingEntryId === log.id ? (
													<div style={{ display: 'flex', gap: '8px', justifyContent: 'center' }}>
														<button
															className={classes.actionBtn}
															onClick={() => saveEdit(log.id)}
															style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: '18px' }}
															title="Зберегти"
														>✅</button>
														<button
															className={classes.actionBtn}
															onClick={() => setEditingEntryId(null)}
															style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: '18px' }}
															title="Скасувати"
														>❌</button>
													</div>
												) : (
													<div style={{ display: 'flex', gap: '12px', justifyContent: 'center' }}>
														<button
															disabled={isArchiveMode || !isAdmin}
															className={classes.actionBtn}
															onClick={() => setEditingEntryId(log.id)}
															style={{ background: 'none', border: 'none', cursor: 'pointer', opacity: 0.7 }}
															title="Редагувати"
														>✏️</button>
														<button
															disabled={isArchiveMode || !isAdmin}
															className={classes.actionBtn}
															onClick={() => deleteHistoryItem(log)}
															style={{ background: 'none', border: 'none', cursor: 'pointer', opacity: 0.7, color: '#dc3545' }}
															title="Видалити"
														>🗑️</button>
													</div>
												)}
											</td>
										</tr>
									))}
								</tbody>
							</table>
						</div>

						<div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '20px' }}>
							<button
								onClick={() => { setHistoryModal({ ...historyModal, isOpen: false }); setEditingEntryId(null); }}
								className={classes.btnAdd}
								style={{ width: 'auto', padding: '10px 30px', backgroundColor: '#6c757d' }}
							>
								Закрити
							</button>
						</div>
					</div>
				</div>
			)}

			{/* МОДАЛКА РЕДАГУВАННЯ ОБ'ЄКТІВ */}
			{agreementsModalOpen && (
				<div style={{
					position: 'fixed', top: 0, left: 0, width: '100%', height: '100%',
					background: 'rgba(0,0,0,0.8)', zIndex: 2000, display: 'flex', justifyContent: 'center', alignItems: 'center',
					backdropFilter: 'blur(5px)'
				}}>
					<div className={classes.modalContentCustom}>
						<div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '15px', borderBottom: '2px solid #17a2b8', paddingBottom: '10px' }}>
							<h3 className={classes.modalTitle} style={{ margin: 0, color: '#17a2b8' }}>
								🏗️ Редагування списку об'єктів
							</h3>
							<button
								onClick={() => { setAgreementsModalOpen(false); setEditingAgreementIndex(null); setEditingAgreementValue(''); }}
								style={{ background: 'none', border: 'none', fontSize: '24px', cursor: 'pointer', color: '#888' }}
							>✕</button>
						</div>

						<div className={classes.historyTableContainer}>
							<table className={classes.invoiceTable} style={{ width: '100%', borderCollapse: 'collapse' }}>
								<thead>
									<tr style={{ background: '#f8f9fa' }}>
										<th style={{ padding: '12px', textAlign: 'left' }}>Назва об'єкта</th>
										<th style={{ padding: '12px', textAlign: 'center', width: '120px' }}>Дії</th>
									</tr>
								</thead>
								<tbody>
									{(objectAgreements || []).length === 0 ? (
										<tr>
											<td colSpan="2" style={{ padding: '20px', textAlign: 'center', color: '#666' }}>
												Список об'єктів порожній
											</td>
										</tr>
									) : (
										(objectAgreements || []).map((objName, idx) => (
											<tr key={`${objName}-${idx}`} style={{ borderBottom: '1px solid #eee' }}>
												<td data-label="Назва об'єкта" style={{ padding: '10px', fontSize: '13px', color: '#333' }}>
													{editingAgreementIndex === idx ? (
														<input
															type="text"
															value={editingAgreementValue}
															onChange={(e) => setEditingAgreementValue(e.target.value)}
															onKeyDown={(e) => {
																if (e.key === 'Enter') {
																	e.preventDefault();
																	handleSaveAgreementEdit(idx);
																}
																if (e.key === 'Escape') {
																	e.preventDefault();
																	setEditingAgreementIndex(null);
																	setEditingAgreementValue('');
																}
															}}
															autoFocus
															style={{
																width: '100%',
																maxWidth: '340px',
																padding: '6px 8px',
																border: '1px solid #17a2b8',
																borderRadius: '4px',
																fontSize: '13px'
															}}
														/>
													) : (
														<strong>{objName}</strong>
													)}
												</td>

												<td data-label="Дії" className={classes.actionsCell}>
													{editingAgreementIndex === idx ? (
														<div style={{ display: 'flex', gap: '8px', justifyContent: 'center' }}>
															<button
																type="button"
																className={classes.actionBtn}
																onClick={() => handleSaveAgreementEdit(idx)}
																style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: '18px' }}
																title="Зберегти"
															>✅</button>
															<button
																type="button"
																className={classes.actionBtn}
																onClick={() => { setEditingAgreementIndex(null); setEditingAgreementValue(''); }}
																style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: '18px' }}
																title="Скасувати"
															>❌</button>
														</div>
													) : (
														<div style={{ display: 'flex', gap: '12px', justifyContent: 'center' }}>
															<button
																type="button"
																disabled={isArchiveMode || !isAdmin}
																className={classes.actionBtn}
																onClick={() => {
																	setEditingAgreementIndex(idx);
																	setEditingAgreementValue(objName);
																}}
																style={{ background: 'none', border: 'none', cursor: 'pointer', opacity: 0.7 }}
																title="Редагувати"
															>✏️</button>
															<button
																type="button"
																disabled={isArchiveMode || !isAdmin}
																className={classes.actionBtn}
																onClick={() => handleDeleteAgreement(idx)}
																style={{ background: 'none', border: 'none', cursor: 'pointer', opacity: 0.7, color: '#dc3545' }}
																title="Видалити"
															>🗑️</button>
														</div>
													)}
												</td>
											</tr>
										))
									)}
								</tbody>
							</table>
						</div>

						<div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '20px' }}>
							<button
								type="button"
								onClick={() => { setAgreementsModalOpen(false); setEditingAgreementIndex(null); setEditingAgreementValue(''); }}
								className={classes.btnAdd}
								style={{ width: 'auto', padding: '10px 30px', backgroundColor: '#6c757d' }}
							>
								Закрити
							</button>
						</div>
					</div>
				</div>
			)}
		</div>
	);
};

const InvoicesPage = ({
	hasAccount, customerName, customerId,
	invoices: rawInvoices, // Перейменували
	allInvoices: rawAllInvoices, // Перейменували
	invoicesReturn: rawInvoicesReturn = [],
	allInvoicesReturn: rawAllInvoicesReturn = [],
	invoicesSummary: rawInvoicesSummary,
	invoicesSummaryReturn: rawInvoicesSummaryReturn,
	fetchInvoices, fetchInvoicesReturn, fetchInvoicesSummary, fetchInvoicesSummaryReturn,
	customers, notifications: rawNotifications, fetchOrderNotifications, deleteNotification, clearNotifications,
	usedMaterials: rawUsedMaterials, // Перейменували
	usedMaterialsHistory: rawUsedMaterialsHistory, // Перейменували
	allUsedMaterialsHistory: rawAllUsedMaterialsHistory,
	remainingMaterials: rawRemainingMaterials,
	remainingMaterialsStart: rawRemainingMaterialsStart,
	fetchRemainingMaterialsStart, // Функція завантаження (для useEffect)
	setRemainingMaterialsStart, // Функція оновлення (для інпутів)
	fetchUsedMaterialsHistoryAction,
	fetchAllUsedMaterialsHistoryAction,
	fetchAllInvoices, fetchAllInvoicesReturn,
	fetchUsedMaterials, addUsedMaterial, stock
}) => {



	const [visibleTables, setVisibleTables] = useState({
		notifications: true,
		orders: true,              // Таблиця "Активні сповіщення"
		totalTakenProduct: true,   // Таблиця "Загальна кількість взятого товару"
		remainingInStock: true,    // Таблиця "Залишок на складі"
		usedMaterials: true,       // Таблиця в UsedMaterialsTable
		crewReport: true           // Таблиця в CrewInventoryReport
	});

	const toggleTable = (tableName) => {
		setVisibleTables(prev => ({
			...prev,
			[tableName]: !prev[tableName]
		}));
	};

	const agreementInputRef = useRef(null);

	const [selectedUser, setSelectedUser] = useState(customerId || '');
	console.log('first_selectedUser', selectedUser)
	// Коментар: НОВЕ: Стейт для збереження вибраного напарника
	const [partnerUser, setPartnerUser] = useState('');
	const [admins, setAdmins] = useState({});


	const [months, setMonths] = useState([]);
	const [selectedMonth, setSelectedMonth] = useState('');
	const [availableSnapshots, setAvailableSnapshots] = useState([]);
	const [selectedSnapshot, setSelectedSnapshot] = useState('');
	const [fullArchive, setFullArchive] = useState(null);
	const [liveDynamicProductIds, setLiveDynamicProductIds] = useState([]); // Сюди підуть ID з Firebase Settings
	const [liveDynamicUserIds, setLiveDynamicUserIds] = useState([]);
	const [objectAgreements, setObjectAgreements] = useState([]);
	const [partnerRemainingStart, setPartnerRemainingStart] = useState({});
	const [partnerRealRemaining, setPartnerRealRemaining] = useState({});
	const [globalSearchTerm, setGlobalSearchTerm] = useState("");
	const isArchiveMode = !!fullArchive;

	const [allArchiveUsedMaterialsHistory, setAllArchiveUsedMaterialsHistory] = useState(null);
	const [isLoadingAllArchives, setIsLoadingAllArchives] = useState(false);
	const [isSearchAllArchives, setIsSearchAllArchives] = useState(false);

	const loadAllArchivesUsedMaterialsHistory = async () => {
		if (allArchiveUsedMaterialsHistory) {
			return allArchiveUsedMaterialsHistory;
		}

		setIsLoadingAllArchives(true);
		try {
			const snapshot = await firebase.database().ref('archive').once('value');
			const archiveRoot = snapshot.val() || {};

			const mergedHistory = {};
			let entryCounter = 0;

			Object.entries(archiveRoot).forEach(([monthKey, monthSnapshots]) => {
				if (!monthSnapshots || typeof monthSnapshots !== 'object') return;

				Object.entries(monthSnapshots).forEach(([snapshotKey, snapshotData]) => {
					const historyByUser = snapshotData?.usedMaterialsHistoryHistory;
					if (!historyByUser || typeof historyByUser !== 'object') return;

					Object.entries(historyByUser).forEach(([uId, userProducts]) => {
						if (!userProducts || typeof userProducts !== 'object') return;

						if (!mergedHistory[uId]) {
							mergedHistory[uId] = {};
						}

						Object.entries(userProducts).forEach(([productId, logsObj]) => {
							if (!logsObj || typeof logsObj !== 'object') return;

							if (!mergedHistory[uId][productId]) {
								mergedHistory[uId][productId] = {};
							}

							Object.entries(logsObj).forEach(([logKey, logData]) => {
								if (!logData || typeof logData !== 'object') return;
								const uniqueKey = `${monthKey}_${snapshotKey}_${logKey}_${entryCounter++}`;
								mergedHistory[uId][productId][uniqueKey] = {
									...logData,
									_archiveSource: `${monthKey} (${snapshotKey.replace('_', ' ')})`
								};
							});
						});
					});
				});
			});

			setAllArchiveUsedMaterialsHistory(mergedHistory);
			return mergedHistory;
		} catch (err) {
			console.error("Помилка завантаження всіх архівів:", err);
			throw err;
		} finally {
			setIsLoadingAllArchives(false);
		}
	};

	const [allArchiveInvoicesBundle, setAllArchiveInvoicesBundle] = useState(null);

	const loadAllArchivesInvoicesAndReturns = async () => {
		if (allArchiveInvoicesBundle) {
			return allArchiveInvoicesBundle;
		}

		setIsLoadingAllArchives(true);
		try {
			const snapshot = await firebase.database().ref('archive').once('value');
			const archiveRoot = snapshot.val() || {};
			console.log("🗂️ Місяці в archive:", Object.keys(archiveRoot));

			const archivedInvoices = [];
			const archivedReturns = [];

			Object.entries(archiveRoot).forEach(([monthKey, monthSnapshots]) => {
				if (!monthSnapshots || typeof monthSnapshots !== 'object') return;

				Object.entries(monthSnapshots).forEach(([snapshotKey, snapshotData]) => {
					if (!snapshotData || typeof snapshotData !== 'object') return;
					console.log(`📸 Знімок ${monthKey}/${snapshotKey} ключі:`, Object.keys(snapshotData));

					const sourceLabel = `${monthKey} (${snapshotKey.replace('_', ' ')})`;

					const extractOrdersByCustomer = (branchData, targetArray) => {
						if (!branchData || typeof branchData !== 'object') return;

						Object.entries(branchData).forEach(([custKey, ordersMap]) => {
							if (!ordersMap || typeof ordersMap !== 'object') return;

							const ordersList = Array.isArray(ordersMap)
								? ordersMap
								: Object.entries(ordersMap).map(([ordKey, ordVal]) => ({
									id: ordVal?.id || ordKey,
									idOrderHistory: ordVal?.idOrderHistory || ordKey,
									...(typeof ordVal === 'object' ? ordVal : {})
								}));

							ordersList.forEach(entry => {
								if (!entry || typeof entry !== 'object') return;
								const resolvedCustomerId = entry.customerId ?? entry.userId ?? custKey;
								targetArray.push({
									...entry,
									customerId: String(resolvedCustomerId),
									_archiveSource: entry._archiveSource || sourceLabel
								});
							});
						});
					};

					extractOrdersByCustomer(snapshotData.invoicesHistory, archivedInvoices);
					extractOrdersByCustomer(snapshotData.invoicesReturnHistory, archivedReturns);
					extractOrdersByCustomer(snapshotData.invoices, archivedInvoices);
					extractOrdersByCustomer(snapshotData.invoicesReturn, archivedReturns);
				});
			});

			console.log("📦 Підсумок архівних замовлень:", {
				invoices: archivedInvoices.length,
				returns: archivedReturns.length
			});

			const bundle = {
				invoices: archivedInvoices,
				returns: archivedReturns
			};

			setAllArchiveInvoicesBundle(bundle);
			return bundle;
		} catch (err) {
			console.error("❌ Помилка завантаження архівних замовлень:", err);
			alert("Помилка при завантаженні архівів: " + err.message);
			return { invoices: [], returns: [] };
		} finally {
			setIsLoadingAllArchives(false);
		}
	};

	const invoices = useMemo(() => {
		if (isArchiveMode) {
			const archiveAll = fullArchive?.invoicesHistory || {};
			const customerInvoices = archiveAll[selectedUser] || {};
			// Захист: перетворюємо на масив, бо Firebase може повернути об'єкт з ключами "0", "1"...
			return Array.isArray(customerInvoices) ? customerInvoices : Object.values(customerInvoices);
		}
		return rawInvoices || [];
	}, [isArchiveMode, fullArchive, rawInvoices, selectedUser]);

	const invoicesReturn = useMemo(() => {
		if (isArchiveMode) {
			const archiveAll = fullArchive?.invoicesReturnHistory || {};
			const customerData = archiveAll[selectedUser] || {};
			return Array.isArray(customerData) ? customerData : Object.values(customerData);
		}
		return rawInvoicesReturn || [];
	}, [isArchiveMode, fullArchive, rawInvoicesReturn, selectedUser]);

	const allInvoices = useMemo(() => {
		if (isArchiveMode) {
			// Беремо всі інвойси всіх користувачів з архіву
			const archiveAll = fullArchive?.invoicesHistory || {};
			const flattenedList = [];

			// Перетворюємо структуру { userId: { invId: {...} } } на плаский масив
			Object.keys(archiveAll).forEach(userId => {
				const userInvs = archiveAll[userId] || {};
				// Перетворюємо об'єкт інвойсів конкретного юзера в масив
				const invArray = Array.isArray(userInvs) ? userInvs : Object.values(userInvs);

				invArray.forEach(inv => {
					flattenedList.push({ ...inv, customerId: userId });
				});
			});

			return flattenedList;
		}
		// Якщо не архів — повертаємо сирі дані з Redux
		return rawAllInvoices || [];
	}, [isArchiveMode, fullArchive, rawAllInvoices]);

	const allInvoicesReturn = useMemo(() => {
		if (isArchiveMode) {
			// Беремо всі повернення всіх користувачів з архіву
			const archiveAllReturns = fullArchive?.invoicesReturnHistory || {};
			const flattenedReturns = [];

			Object.keys(archiveAllReturns).forEach(userId => {
				const userRets = archiveAllReturns[userId] || {};
				const retArray = Array.isArray(userRets) ? userRets : Object.values(userRets);

				retArray.forEach(ret => {
					flattenedReturns.push({ ...ret, customerId: userId });
				});
			});

			return flattenedReturns;
		}
		// Якщо не архів — повертаємо сирі дані з Redux
		return rawAllInvoicesReturn || [];
	}, [isArchiveMode, fullArchive, rawAllInvoicesReturn]);

	const invoicesSummary = useMemo(() => {
		if (isArchiveMode) {
			const archiveAll = fullArchive?.invoicesSummaryHistory || {};
			const mainData = archiveAll[selectedUser] || {};
			const partnerData = archiveAll[partnerUser] || {}; // Дані напарника

			// Збираємо всі унікальні ID товарів від обох
			const allPids = new Set([...Object.keys(mainData), ...Object.keys(partnerData)]);

			// Перетворюємо в масив, як ви і робили раніше
			return Array.from(allPids).map(pid => {
				const m = mainData[pid] || {};
				const p = partnerData[pid] || {};

				return {
					// Беремо дані з того об'єкта, де вони є (або з майстра, або з напарника)
					...(m.productId ? m : p),
					productId: m.productId || p.productId || Number(pid),
					// ГОЛОВНЕ: Сумуємо кількість обох працівників
					totalQuantity: Number(m.totalQuantity || 0) + Number(p.totalQuantity || 0)
				};
			});
		}
		return rawInvoicesSummary || [];
	}, [isArchiveMode, fullArchive, rawInvoicesSummary, selectedUser, partnerUser]);

	const invoicesSummaryReturn = useMemo(() => {
		if (isArchiveMode) {
			const archiveAll = fullArchive?.invoicesSummaryReturnHistory || {};
			const mainData = archiveAll[selectedUser] || {};
			const partnerData = archiveAll[partnerUser] || {};

			const allPids = new Set([...Object.keys(mainData), ...Object.keys(partnerData)]);

			return Array.from(allPids).map(pid => {
				const m = mainData[pid] || {};
				const p = partnerData[pid] || {};

				return {
					...(m.productId ? m : p),
					productId: m.productId || p.productId || Number(pid),
					totalQuantity: Number(m.totalQuantity || 0) + Number(p.totalQuantity || 0)
				};
			});
		}
		return rawInvoicesSummaryReturn || [];
	}, [isArchiveMode, fullArchive, rawInvoicesSummaryReturn, selectedUser, partnerUser]);

	// 2. Матеріали та звіти

	const usedMaterials = useMemo(() => {
		if (isArchiveMode) {
			const archiveAll = fullArchive?.usedMaterialsHistory || {};
			const mainUsed = archiveAll[selectedUser] || {};
			const partnerUsed = archiveAll[partnerUser] || {};

			const combined = { ...mainUsed };
			Object.entries(partnerUsed).forEach(([pid, qty]) => {
				combined[pid] = (Number(combined[pid]) || 0) + Number(qty);
			});
			return combined;
		}
		return rawUsedMaterials || {};
	}, [isArchiveMode, fullArchive, rawUsedMaterials, selectedUser, partnerUser]);

	const usedMaterialsHistory = useMemo(() => {
		if (isArchiveMode) {
			// УВАГА: Перевірте назву поля. 
			// Судячи з логів, зараз ви берете fullArchive.usedMaterials (цифри), 
			// а треба брати fullArchive.usedMaterialsHistory (об'єкт з логами).
			const archiveHistoryAll = fullArchive?.usedMaterialsHistoryHistory || {};
			const historyData = archiveHistoryAll[selectedUser] || {};

			if (isArchiveMode) {
				console.log("Archive History Data for user:", historyData);
			}

			return historyData;
		}

		return rawUsedMaterialsHistory || {};
	}, [isArchiveMode, fullArchive, rawUsedMaterialsHistory, selectedUser]);

	const allUsedMaterialsHistory = useMemo(() => {
		if (isArchiveMode) {
			// Якщо ми в архіві, беремо ВСЮ історію списань з архіву
			// Використовуємо ту саму назву поля, яку ви знайшли: usedMaterialsHistoryHistory
			const archiveAllHistory = fullArchive?.usedMaterialsHistoryHistory || {};

			if (isArchiveMode) {
				console.log("Global Archive History Data:", archiveAllHistory);
			}

			return archiveAllHistory;
		}

		// Якщо не в архіві — повертаємо сирі дані з Redux (всі екіпажі)
		return rawAllUsedMaterialsHistory || {};
	}, [isArchiveMode, fullArchive, rawAllUsedMaterialsHistory]);

	const remainingMaterials = useMemo(() => {
		if (isArchiveMode) {
			return fullArchive?.remainingMaterialsHistory?.[selectedUser] || {};
		}
		return rawRemainingMaterials || {};
	}, [isArchiveMode, fullArchive, rawRemainingMaterials, selectedUser]);

	// 3. Склад (stock)
	const currentStock = useMemo(() => {
		// 1. LIVE-режим: без змін
		if (!isArchiveMode) {
			return stock || [];
		}

		// 2. АРХІВНИЙ режим:
		const archiveData = fullArchive?.stockAtThatTime || {};

		// Перетворюємо архів у Map для швидкого пошуку
		const archiveMap = Array.isArray(archiveData)
			? archiveData.reduce((acc, item) => ({ ...acc, [item.id]: item.quantity }), {})
			: archiveData;

		// 3. Обробка списку
		return (stock || [])
			.map(product => {
				const archivedQty = archiveMap[product.id];

				// Перевіряємо, чи існував товар в архіві (чи є ключ в об'єкті)
				const existsInArchive = archivedQty !== undefined;

				return {
					...product,
					// Якщо є в архіві — беремо кількість, якщо ні — ставимо "x"
					quantity: existsInArchive ? archivedQty : "не було"
				};
			});
		// Якщо ви хочете ПОВНІСТЮ приховати ті, що не в архіві, 
		// розкоментуйте рядок нижче:
		// .filter(p => p.quantity !== "не було"); 

	}, [isArchiveMode, fullArchive, stock]); // Переконайся, що fullArchive тут є

	// 4. Початкові залишки (для розрахунків у звіті)
	const remainingMaterialsStart = useMemo(() => {
		if (isArchiveMode) {
			// Беремо початкові залишки з архіву
			return fullArchive?.remainingMaterialsStartHistory?.[selectedUser] || {};
		}
		// Беремо "живі" початкові залишки з Redux
		return rawRemainingMaterialsStart || {};
	}, [isArchiveMode, fullArchive, rawRemainingMaterialsStart, selectedUser]);

	// Створюємо функцію для оновлення залишків у Redux
	const handleUpdateRemainingStart = (pid, value) => {
		const updatedData = {
			...remainingMaterialsStart,
			[pid]: value
		};
		// Викликаємо екшен Redux
		setRemainingMaterialsStart(updatedData);
	};

	// 5. Налаштування (ID товарів для звітів)
	const dynamicProductIds = useMemo(() => {
		if (isArchiveMode) {
			// 1. Беремо ID з налаштувань архіву (якщо вони є)
			// в fullArchive не зберігає settings
			// const archiveSettings = fullArchive?.settings?.productsForWorkOrders || [];

			// // 2. ДОДАТКОВО: Беремо всі ID, які реально є в історії списань цього архіву
			// const historyData = fullArchive?.usedMaterialsHistory?.[selectedUser] || {};
			// const idsFromHistory = Object.keys(historyData).map(id => Number(id));

			// // Об'єднуємо обидва списки і прибираємо дублікати
			// const combinedIds = Array.from(new Set([...archiveSettings, ...idsFromHistory]));

			// return combinedIds.length > 0 ? combinedIds : [];
		}

		// Live-режим залишається як був
		return liveDynamicProductIds;
	}, [isArchiveMode, fullArchive, liveDynamicProductIds, selectedUser]);

	const dynamicUserIds = useMemo(() => {
		if (isArchiveMode) {
			// 1. Беремо ID клієнтів з налаштувань архіву
			const archiveSettings = fullArchive?.settings?.clientsForWorkOrders || [];

			// 2. Додатково можна витягнути ID клієнтів, які реально фігурують в інвойсах архіву
			const idsFromInvoices = Object.keys(fullArchive?.invoicesHistory || {}).map(Number);

			const combinedIds = Array.from(new Set([...archiveSettings, ...idsFromInvoices]));
			return combinedIds.length > 0 ? combinedIds : [];
		}

		// Live-режим (стейт, який ми отримуємо з useEffect)
		return liveDynamicUserIds;
	}, [isArchiveMode, fullArchive, liveDynamicUserIds]);

	const idThisCustomers = window.localStorage.getItem("idThisCustomers");

	// Додайте це на початку рендеру (всередині компонента InvoicesPage)
	console.log('--- RENDER CHECK ---');
	console.log('Current selectedUser ID (from state):', selectedUser); // ми використовуємо стан selectedUser
	console.log('Current usedMaterials (from Redux):', usedMaterials); // використовуємо деструктурований пропс

	// Перевіряємо: користувач залогінений ТА має відповідне поле "true" у базі адмінів
	const isAdminInvoices = hasAccount && !!admins[idThisCustomers]?.invoices;
	const isAdminUsedMaterials = hasAccount && !!admins[idThisCustomers]?.usedMaterials;
	const isAdminFullAccess = hasAccount && !!admins[idThisCustomers]?.fullAccess;

	// 6. Сповіщення (Notifications)
	const notifications = useMemo(() => {
		if (isArchiveMode) {
			const rawData = fullArchive?.orderNotificationsHistory || {};

			// Перетворюємо вкладену структуру в плоский масив сповіщень
			const allNotifications = [];

			Object.entries(rawData).forEach(([cId, orders]) => {
				// orders — це об'єкт з замовленнями конкретного клієнта
				Object.values(orders).forEach(order => {
					allNotifications.push({
						...order,
						// На всяк випадок переконуємось, що ID на місці
						customerId: order.customerId || cId,
						orderId: order.orderId || order.id
					});
				});
			});

			// Сортуємо за номером замовлення (від більшого до меншого)
			allNotifications.sort((a, b) => {
				const idA = parseInt(a.orderId || 0);
				const idB = parseInt(b.orderId || 0);
				return idB - idA;
			});

			if (isAdminInvoices) {
				return allNotifications;
			} else {
				return allNotifications.filter(n => String(n.customerId) === String(selectedUser));
			}
		}
		return rawNotifications || [];
	}, [isArchiveMode, fullArchive, rawNotifications, selectedUser, isAdminInvoices]);

	useEffect(() => {

		// Якщо користувач авторизований і ми НЕ в режимі архіву

		if (hasAccount && !isArchiveMode) {
			// Завантажуємо всю базу списань
			fetchAllUsedMaterialsHistoryAction();

			// Завантажуємо всю базу інвойсів (накладних)
			fetchAllInvoices();

			// Завантажуємо всю базу повернень
			fetchAllInvoicesReturn();
		}

	}, [hasAccount, isArchiveMode, fetchAllInvoices, fetchAllInvoicesReturn, fetchAllUsedMaterialsHistoryAction]);

	const handlePrintMaterialGlobalSearch = async (searchQuery) => {
		try {
			if (!searchQuery || searchQuery.trim() === "") return alert("Введіть назву товару");

			let localInvoices = allInvoices || [];
			let localReturns = allInvoicesReturn || [];
			const localCustomers = customers || [];

			const query = searchQuery.toLowerCase().trim();
			const currentDate = new Date().toLocaleString('uk-UA');
			let modeTitle = isArchiveMode ? "АРХІВ" : "ПОТОЧНІ ДАНІ";

			if (isSearchAllArchives && typeof loadAllArchivesInvoicesAndReturns === 'function') {
				const archivedBundle = await loadAllArchivesInvoicesAndReturns();
				localInvoices = [...localInvoices, ...(archivedBundle?.invoices || [])];
				localReturns = [...localReturns, ...(archivedBundle?.returns || [])];
				modeTitle = "LIVE + ВСІ АРХІВИ";
			}

			console.log("--- КРОК 1: ЗАПУСК ПОШУКУ ---", {
				пошуковийЗапит: query,
				режим: modeTitle,
				інвойсівВсього: localInvoices.length,
				поверненьВсього: localReturns.length,
				клієнтівВсього: localCustomers.length
			});

			const resultsByUser = {};

			const allTransactions = [
				...localInvoices.map(inv => ({ ...inv, _isReturn: false })),
				...localReturns.map(ret => ({ ...ret, _isReturn: true }))
			];

			console.log("--- КРОК 2: ОБ'ЄДНАНИЙ МАСИВ ---", {
				всьогоТранзакцій: allTransactions.length
			});

			allTransactions.forEach((trans) => {
				const items = Array.isArray(trans.items)
					? trans.items
					: Object.values(trans.orderData || {});

				const matchedItems = items.filter(it => it.name?.toLowerCase().includes(query));

				if (matchedItems.length > 0) {
					const uId = String(trans.customerId);
					const userObj = localCustomers.find(c => String(c.id) === uId);
					const userName = userObj ? userObj.name : `Екіпаж ID: ${uId}`;

					if (Object.keys(resultsByUser).length < 5) {
						console.log(`Знайдено у: ${userName}`, {
							orderId: trans.idOrderHistory || trans.id,
							matchedItemsCount: matchedItems.length
						});
					}

					if (!resultsByUser[userName]) resultsByUser[userName] = [];

					resultsByUser[userName].push({
						...trans,
						matchedItems
					});
				}
			});

			console.log("--- КРОК 3: РЕЗУЛЬТАТИ ---", {
				знайденоДляКористувачів: Object.keys(resultsByUser).length,
				саміКористувачі: Object.keys(resultsByUser)
			});

			if (Object.keys(resultsByUser).length === 0) {
				return alert(`Нічого не знайдено для "${searchQuery}" у режимі ${modeTitle}`);
			}

			let reportHtml = `
            <html>
            <head>
                <title>Звіт по замовленнях: ${searchQuery}</title>
                <style>
                    body { font-family: 'Segoe UI', sans-serif; padding: 20px; color: #333; }
                    .header { text-align: center; border-bottom: 3px solid #17a2b8; margin-bottom: 20px; padding-bottom: 10px; }
                    .mode-badge { background: ${isSearchAllArchives ? '#2c5282' : (isArchiveMode ? '#e67e22' : '#27ae60')}; color: white; padding: 2px 8px; border-radius: 10px; font-size: 13px; }
                    .user-section { margin-bottom: 40px; border: 1px solid #ccc; border-radius: 8px; overflow: hidden; page-break-inside: avoid; }
                    .user-header { background: #17a2b8; color: white; padding: 10px 15px; font-size: 18px; font-weight: bold; }
                    table { width: 100%; border-collapse: collapse; background: white; }
                    th, td { border: 1px solid #999; padding: 8px; text-align: left; font-size: 13px; }
                    th { background: #f2f2f2; font-weight: bold; }
                    .return-row { background-color: #fff5f5; }
                    .comment-box { background-color: #fff9db; color: #856404; font-size: 12px; padding: 5px; }
                    .total-row { background: #eee; font-weight: bold; }
                    @media print { .no-print { display: none; } }
                    .no-print { text-align: center; margin: 20px; }
                </style>
            </head>
            <body>
                <div class="header">
                    <h2>📑 Глобальний звіт по замовленнях: "${searchQuery}"</h2>
                    <p><span class="mode-badge">${modeTitle}</span> &nbsp; 📅 ${currentDate}</p>
                </div>
        `;

			Object.keys(resultsByUser).sort().forEach(userName => {
				reportHtml += `
                <div class="user-section">
                    <div class="user-header">👤 Клієнт/Екіпаж: ${userName}</div>
                    <table>
                        <thead>
                            <tr>
                                <th style="width: 100px;">ID</th>
                                <th>Товар</th>
                                <th style="width: 120px; text-align: right;">Кількість</th>
                                <th style="width: 150px;">Дата</th>
                            </tr>
                        </thead>
                        <tbody>
            `;

				let userGrandTotal = 0;

				resultsByUser[userName].forEach(trans => {
					const isRet = trans._isReturn;
					const orderComment = trans.orderComment || trans.comment || "";
					const itemsCount = trans.matchedItems.length;
					const totalRows = itemsCount + (orderComment ? 1 : 0);
					const archiveNote = trans._archiveSource ? ` [Архів: ${trans._archiveSource}]` : "";

					trans.matchedItems.forEach((item, idx) => {
						const q = Number(item.quantity || 0);
						const displayQ = isRet ? -q : q;
						userGrandTotal += displayQ;

						reportHtml += `
                        <tr class="${isRet ? 'return-row' : ''}">
                            ${idx === 0 ? `<td rowspan="${totalRows}" style="vertical-align: top; font-weight: bold;">
                                ${isRet ? '<span style="color: red;">↩ </span>' : ''}${trans.idOrderHistory || trans.id}
                            </td>` : ''}
                            <td>
                                <b>${item.name}</b>
                                ${(item.comment || archiveNote) ? `<div style="color: #d35400; font-size: 11px;">📝 ${item.comment || ''}${archiveNote}</div>` : ''}
                            </td>
                            <td style="text-align: right; ${isRet ? 'color: red; font-weight: bold;' : ''}">
                                ${displayQ} ${item.units || ''}
                            </td>
                            ${idx === 0 ? `<td rowspan="${totalRows}" style="vertical-align: top;">${trans.date || ''}</td>` : ''}
                        </tr>
                    `;
					});

					if (orderComment) {
						reportHtml += `
                        <tr class="${isRet ? 'return-row' : ''}">
                            <td colspan="2" class="comment-box"><b>💬 Коментар:</b> ${orderComment}</td>
                        </tr>
                    `;
					}
				});

				reportHtml += `
                            <tr class="total-row">
                                <td colspan="2" style="text-align: right;">ЗАГАЛЬНИЙ ПІДСУМОК ПО КЛІЄНТУ:</td>
                                <td style="text-align: right;">${userGrandTotal.toFixed(2)}</td>
                                <td></td>
                            </tr>
                        </tbody>
                    </table>
                </div>
            `;
			});

			reportHtml += `
                <div class="no-print">
                    <button style="padding: 10px 20px; cursor: pointer;" onclick="window.print()">🖨️ Друкувати звіт</button>
                </div>
            </body></html>
        `;

			const win = window.open("", "_blank", "width=1000,height=850");
			if (win) {
				win.document.write(reportHtml);
				win.document.close();
			}

		} catch (e) {
			console.error("Глобальний пошук ПОМИЛКА КРИТИЧНА:", e);
			alert("Помилка при генерації звіту. Деталі в консолі.");
		}
	};

	const handlePrintObjectsAgreementsReport = async () => {
		try {
			console.log("--- 🚀 START GLOBAL OBJECTS REPORT GENERATION ---");

			const productsList = stock || [];
			const customersList = customers || [];

			const mergeHistorySources = (baseHistory = {}, extraHistory = {}) => {
				const merged = {};
				let idx = 0;

				const appendSource = (sourceObj, fallbackTag = "") => {
					if (!sourceObj || typeof sourceObj !== 'object') return;

					Object.entries(sourceObj).forEach(([uId, userProducts]) => {
						if (!userProducts || typeof userProducts !== 'object') return;
						if (!merged[uId]) merged[uId] = {};

						Object.entries(userProducts).forEach(([productId, logsObj]) => {
							if (!logsObj || typeof logsObj !== 'object') return;
							if (!merged[uId][productId]) merged[uId][productId] = {};

							Object.entries(logsObj).forEach(([logKey, logData]) => {
								if (!logData || typeof logData !== 'object') return;
								const uniqueKey = `${logKey}_${fallbackTag}_${idx++}`;
								merged[uId][productId][uniqueKey] = {
									...logData,
									_archiveSource: logData._archiveSource || fallbackTag
								};
							});
						});
					});
				};

				appendSource(baseHistory, "LIVE");
				appendSource(extraHistory, "АРХІВ");

				return merged;
			};

			let historyData = allUsedMaterialsHistory || {};
			let modeTitle = isArchiveMode ? "АРХІВ" : "ПОТОЧНІ ДАНІ";

			if (isSearchAllArchives && typeof loadAllArchivesUsedMaterialsHistory === 'function') {
				const archiveHistory = await loadAllArchivesUsedMaterialsHistory();
				historyData = mergeHistorySources(historyData, archiveHistory || {});
				modeTitle = "LIVE + ВСІ АРХІВИ";
			}

			if (!historyData || Object.keys(historyData).length === 0) {
				return alert(isArchiveMode ? "Архів порожній або ще завантажується..." : "Дані про списання відсутні.");
			}

			const currentDate = new Date().toLocaleString('uk-UA');

			// 1. ГРУПУВАННЯ ДАНИХ: Екіпаж -> Угода -> Товари/Події
			const resultsByCrew = {};

			Object.keys(historyData).forEach(uId => {
				const userProducts = historyData[uId] || {};
				const userObj = customersList.find(c => String(c.id) === String(uId));
				const crewDisplayName = userObj ? `${userObj.name} (${uId})` : `Екіпаж ID: ${uId}`;

				const stockMap = new Map((productsList || []).map(s => [Number(s.productId || s.id), s]));
				const summaryMap = new Map((invoicesSummary || []).map(s => [Number(s.productId), s]));

				const agreementsMap = {};

				Object.keys(userProducts).forEach(productId => {
					const histRaw = userProducts[productId];
					if (histRaw) {
						const hist = Object.values(histRaw);
						const productFromStock = stockMap.get(Number(productId));
						const userInventory = summaryMap.get(Number(productId));

						const name = productFromStock?.name || userInventory?.name || `Товар #${productId}`;
						const units = productFromStock?.units || userInventory?.units || '';

						hist.forEach(log => {
							const agreement = String(log.agreement || "Без угоди").trim();

							// 🛑 ВІДСІЧЕННЯ: якщо угода складається ВИКЛЮЧО з цифр — пропускаємо її
							if (/^\d+$/.test(agreement)) {
								return;
							}

							if (!agreementsMap[agreement]) agreementsMap[agreement] = [];

							const archiveNote = log._archiveSource ? ` [Архів: ${log._archiveSource}]` : "";

							agreementsMap[agreement].push({
								name,
								quantity: Number(log.value || 0),
								units,
								comment: `${log.comment || ""}${archiveNote}`.trim(),
								date: log.createdAt
									? new Date(log.createdAt).toLocaleString("uk-UA", { day: '2-digit', month: '2-digit', year: '2-digit' })
									: "---"
							});
						});
					}
				});

				// Якщо у цього екіпажа є угоди (що не складаються лише з цифр), додаємо до загального списку
				if (Object.keys(agreementsMap).length > 0) {
					resultsByCrew[crewDisplayName] = agreementsMap;
				}
			});

			if (Object.keys(resultsByCrew).length === 0) {
				return alert("Не знайдено жодної угоди з літерями/словами у вибраному режимі.");
			}

			// 2. ФОРМУВАННЯ HTML ДЛЯ POPUP-ВІКНА
			let reportHtml = `
        <html>
        <head>
            <title>Глобальний звіт по угодах (Об'єкти)</title>
            <style>
                body { font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; padding: 20px; color: #333; line-height: 1.4; }
                .header { text-align: center; border-bottom: 3px solid #4a90e2; margin-bottom: 25px; padding-bottom: 10px; }
                .header h2 { margin: 5px 0; color: #2c3e50; }
                .mode-badge { background: ${isSearchAllArchives ? '#2c5282' : (isArchiveMode ? '#e67e22' : '#27ae60')}; color: white; padding: 3px 10px; border-radius: 12px; font-size: 14px; vertical-align: middle; }
                
                .user-section { margin-bottom: 35px; border: 1px solid #dee2e6; border-radius: 6px; overflow: hidden; page-break-inside: avoid; box-shadow: 0 2px 5px rgba(0,0,0,0.05); }
                .user-header { background: #4a90e2; color: white; padding: 12px 15px; font-size: 18px; font-weight: bold; }
                
                .agreement-section { margin: 15px; border: 1px solid #eee; border-radius: 4px; }
                .agreement-title { background: #17a2b8; color: white; padding: 8px 12px; font-weight: bold; border-radius: 4px 4px 0 0; }
                
                table { width: 100%; border-collapse: collapse; font-size: 13px; }
                th, td { border: 1px solid #dee2e6; padding: 8px 12px; text-align: left; }
                th { background: #f8f9fa; font-weight: bold; }
                tr:nth-child(even) { background-color: #fafafa; }
                
                .no-print { text-align: center; margin: 30px; }
                .btn-print { padding: 12px 30px; background: #28a745; color: white; border: none; border-radius: 5px; cursor: pointer; font-size: 16px; font-weight: bold; box-shadow: 0 2px 4px rgba(0,0,0,0.2); }
                @media print { .no-print { display: none; } body { padding: 0; } .user-section { border: 1px solid #000; } }
            </style>
        </head>
        <body>
            <div class="header">
                <h2>📋 Глобальний звіт списань по угодах (Об'єкти)</h2>
                <p>
                    <span class="mode-badge">${modeTitle}</span> 
                    &nbsp; | &nbsp; 📅 <b>Дата:</b> ${currentDate}
                </p>
            </div>
        `;

			// 3. ВИВЕДЕННЯ ДАНИХ ПО ЕКІПАЖАХ ТА УГОДАХ
			Object.keys(resultsByCrew).sort().forEach(crewName => {
				reportHtml += `<div class="user-section"><div class="user-header">👤 Екіпаж: ${crewName}</div>`;

				const agreementsMap = resultsByCrew[crewName];
				const sortedAgreements = Object.keys(agreementsMap).sort((a, b) =>
					a.localeCompare(b, 'uk', { sensitivity: 'accent', numeric: true })
				);

				sortedAgreements.forEach(agNum => {
					const items = agreementsMap[agNum];
					reportHtml += `
                <div class="agreement-section">
                    <div class="agreement-title">📄 Угода: ${agNum}</div>
                    <table>
                        <thead>
                            <tr>
                                <th style="width: 15%">Дата</th>
                                <th>Товар</th>
                                <th style="width: 15%; text-align: right;">Кількість</th>
                                <th>Примітка</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${items.map(m => `
                                <tr>
                                    <td>${m.date}</td>
                                    <td>${m.name}</td>
                                    <td style="text-align: right;"><b>${m.quantity}</b> ${m.units}</td>
                                    <td>${m.comment}</td>
                                </tr>
                            `).join('')}
                        </tbody>
                    </table>
                </div>
            `;
				});

				reportHtml += `</div>`;
			});

			reportHtml += `
            <div class="no-print">
                <button class="btn-print" onclick="window.print()">
                    🖨️ Роздрукувати звіт
                </button>
            </div>
        </body>
        </html>
        `;

			// 4. ВІДКРИТТЯ POPUP-ВІКНА
			const winWidth = 1100;
			const winHeight = 850;
			const left = (window.screen.width / 2) - (winWidth / 2);
			const top = (window.screen.height / 2) - (winHeight / 2);

			const newWindow = window.open("", "_blank",
				`width=${winWidth},height=${winHeight},top=${top},left=${left},scrollbars=yes,resizable=yes`);

			if (newWindow) {
				newWindow.document.write(reportHtml);
				newWindow.document.close();
			} else {
				alert("Помилка: Браузер заблокував спливаюче вікно. Дозвольте спливаючі вікна для цього сайту.");
			}

		} catch (err) {
			console.error("🛑 Error:", err);
			alert("Помилка: " + err.message);
		}
	};

	const handlePrintUsedMaterialGlobalSearch = async (searchQuery) => {
		try {
			if (!searchQuery || searchQuery.trim() === "") return alert("Введіть назву товару");

			const query = searchQuery.toLowerCase().trim();
			const currentDate = new Date().toLocaleString('uk-UA');
			const productsList = stock || [];
			const customersList = customers || [];

			const mergeHistorySources = (baseHistory = {}, extraHistory = {}) => {
				const merged = {};
				let idx = 0;

				const appendSource = (sourceObj, fallbackTag = "") => {
					if (!sourceObj || typeof sourceObj !== 'object') return;

					Object.entries(sourceObj).forEach(([uId, userProducts]) => {
						if (!userProducts || typeof userProducts !== 'object') return;
						if (!merged[uId]) merged[uId] = {};

						Object.entries(userProducts).forEach(([productId, logsObj]) => {
							if (!logsObj || typeof logsObj !== 'object') return;
							if (!merged[uId][productId]) merged[uId][productId] = {};

							Object.entries(logsObj).forEach(([logKey, logData]) => {
								if (!logData || typeof logData !== 'object') return;
								const uniqueKey = `${logKey}_${fallbackTag}_${idx++}`;
								merged[uId][productId][uniqueKey] = {
									...logData,
									_archiveSource: logData._archiveSource || fallbackTag
								};
							});
						});
					});
				};

				appendSource(baseHistory, "LIVE");
				appendSource(extraHistory, "АРХІВ");

				return merged;
			};

			let historyData = allUsedMaterialsHistory || {};
			let modeTitle = isArchiveMode ? "АРХІВ" : "ПОТОЧНІ ДАНІ";

			if (isSearchAllArchives && typeof loadAllArchivesUsedMaterialsHistory === 'function') {
				const archiveHistory = await loadAllArchivesUsedMaterialsHistory();
				historyData = mergeHistorySources(historyData, archiveHistory || {});
				modeTitle = "LIVE + ВСІ АРХІВИ";
			}

			if (!historyData || Object.keys(historyData).length === 0) {
				return alert(isArchiveMode ? "Архів порожній або ще завантажується..." : "Дані про списання відсутні.");
			}

			const resultsByUser = {};

			Object.keys(historyData).forEach(uId => {
				const userProducts = historyData[uId] || {};
				const userObj = customersList.find(c => String(c.id) === String(uId));
				const userName = userObj ? userObj.name : `Екіпаж ID: ${uId}`;

				Object.keys(userProducts).forEach(prodId => {
					const prodInfo = productsList.find(p => String(p.productId || p.id) === String(prodId));

					if (prodInfo?.name?.toLowerCase().includes(query)) {
						if (!resultsByUser[userName]) {
							resultsByUser[userName] = {};
						}
						if (!resultsByUser[userName][prodId]) {
							resultsByUser[userName][prodId] = {
								name: prodInfo.name,
								units: prodInfo.units || '',
								events: []
							};
						}

						const eventsObj = userProducts[prodId] || {};
						Object.values(eventsObj).forEach(event => {
							resultsByUser[userName][prodId].events.push(event);
						});
					}
				});
			});

			if (Object.keys(resultsByUser).length === 0) {
				return alert(`Нічого не знайдено для "${searchQuery}" у вибраному режимі (${modeTitle})`);
			}

			let reportHtml = `
            <html>
            <head>
                <title>Звіт: ${searchQuery} (${modeTitle})</title>
                <style>
                    body { font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; padding: 20px; color: #333; line-height: 1.4; }
                    .header { text-align: center; border-bottom: 3px solid #4a90e2; margin-bottom: 25px; padding-bottom: 10px; }
                    .header h2 { margin: 5px 0; color: #2c3e50; }
                    .mode-badge { background: ${isSearchAllArchives ? '#2c5282' : (isArchiveMode ? '#e67e22' : '#27ae60')}; color: white; padding: 3px 10px; border-radius: 12px; font-size: 14px; vertical-align: middle; }
                    
                    .user-section { margin-bottom: 35px; border: 1px solid #dee2e6; border-radius: 6px; overflow: hidden; page-break-inside: avoid; box-shadow: 0 2px 5px rgba(0,0,0,0.05); }
                    .user-header { background: #4a90e2; color: white; padding: 12px 15px; font-size: 18px; font-weight: bold; }
                    
                    .product-block { margin: 10px; border: 1px solid #eee; border-radius: 4px; }
                    .product-title { background: #f8f9fa; padding: 10px 15px; font-weight: bold; border-bottom: 1px solid #ddd; display: flex; justify-content: space-between; color: #17a2b8; }
                    
                    table { width: 100%; border-collapse: collapse; font-size: 13px; }
                    th, td { border: 1px solid #eee; padding: 10px 12px; text-align: left; }
                    th { background: #f2f2f2; font-weight: bold; text-transform: uppercase; font-size: 11px; color: #666; }
                    tr:nth-child(even) { background-color: #fafafa; }
                    
                    .no-print { text-align: center; margin: 30px; }
                    .btn-print { padding: 12px 30px; background: #28a745; color: white; border: none; border-radius: 5px; cursor: pointer; font-size: 16px; font-weight: bold; box-shadow: 0 2px 4px rgba(0,0,0,0.2); }
                    @media print { .no-print { display: none; } body { padding: 0; } .user-section { border: 1px solid #000; } }
                </style>
            </head>
            <body>
                <div class="header">
                    <h2>🌍 Глобальний звіт по списанню: "${searchQuery}"</h2>
                    <p>
                        <span class="mode-badge">${modeTitle}</span> 
                        &nbsp; | &nbsp; 📅 <b>Дата:</b> ${currentDate}
                    </p>
                </div>
        `;

			Object.keys(resultsByUser).sort().forEach(userName => {
				reportHtml += `<div class="user-section"><div class="user-header">👤 Майстер: ${userName}</div>`;

				const userMaterials = resultsByUser[userName];
				Object.keys(userMaterials).forEach(prodId => {
					const data = userMaterials[prodId];
					let total = 0;

					const rows = data.events
						.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
						.map(e => {
							const val = Number(e.value || 0);
							total += val;
							const archiveTag = e._archiveSource ? ` [Архів: ${e._archiveSource}]` : "";
							return `
                            <tr>
                                <td style="width: 20%">${e.createdAt ? new Date(e.createdAt).toLocaleString("uk-UA") : "---"}</td>
                                <td style="width: 25%">${e.agreement || "—"}</td>
                                <td style="width: 20%"><b>${val}</b> ${data.units}</td>
                                <td><small>${e.comment || ""}${archiveTag}</small></td>
                            </tr>
                        `;
						}).join('');

					reportHtml += `
                    <div class="product-block">
                        <div class="product-title">
                            <span>📦 ${data.name}</span>
                            <span>Разом: ${total.toFixed(2)} ${data.units}</span>
                        </div>
                        <table>
                            <thead>
                                <tr><th>Дата</th><th>Об'єкт / Угода</th><th>Кількість</th><th>Примітка</th></tr>
                            </thead>
                            <tbody>
                                ${rows}
                            </tbody>
                        </table>
                    </div>
                `;
				});
				reportHtml += `</div>`;
			});

			reportHtml += `
                <div class="no-print">
                    <button class="btn-print" onclick="window.print()">
                        🖨️ Роздрукувати звіт
                    </button>
                </div>
            </body>
            </html>
        `;

			const winWidth = 1100;
			const winHeight = 850;
			const left = (window.screen.width / 2) - (winWidth / 2);
			const top = (window.screen.height / 2) - (winHeight / 2);

			const win = window.open("", "GlobalSearchReport",
				`width=${winWidth},height=${winHeight},top=${top},left=${left},scrollbars=yes,resizable=yes`);

			if (win) {
				win.document.write(reportHtml);
				win.document.close();
			} else {
				alert("Помилка: Браузер заблокував спливаюче вікно. Дозвольте спливаючі вікна для цього сайту.");
			}

		} catch (e) {
			console.error("Помилка генерації звіту:", e);
			alert("Сталася помилка при формуванні звіту. Перевірте консоль.");
		}
	};

	const handleCustomerChange = (e) => {
		const userId = e.target.value;
		setSelectedUser(userId);
		window.localStorage.setItem('idSelectedCustomer', userId);

		// Очищуємо напарника, щоб звіт не показував старий екіпаж
		setPartnerUser('');

	};

	const handlePartnerChange = async (e) => {
		const partnerId = e.target.value;
		console.log("=== ПЕРЕВІРКА НАПАРНИКА ===");
		console.log("Вибраний ID напарника:", partnerId);

		setPartnerUser(partnerId);

		if (partnerId) {
			try {
				// 1. Завантаження залишків на початок
				console.log(`Запит до Firebase: remainingMaterialsStart/${partnerId}`);
				const snapStart = await firebase.database()
					.ref(`remainingMaterialsStart/${partnerId}`)
					.once('value');

				const dataStart = snapStart.val();
				console.log("Отримано Start:", dataStart);
				setPartnerRemainingStart(dataStart || {});

				// 2. Завантаження ФАКТИЧНИХ залишків
				console.log(`Запит до Firebase: remainingMaterials/${partnerId}`);
				const snapReal = await firebase.database()
					.ref(`remainingMaterials/${partnerId}`)
					.once('value');

				const dataReal = snapReal.val();
				console.log("Отримано Real (Fact):", dataReal);

				if (dataReal) {
					setPartnerRealRemaining(dataReal);
					console.log("Стейт partnerRealRemaining оновлено об'єктом");
				} else {
					console.warn("Firebase повернув NULL для фактичних залишків напарника");
					setPartnerRealRemaining({});
				}

			} catch (error) {
				console.error("КРИТИЧНА ПОМИЛКА Firebase:", error);
				setPartnerRemainingStart({});
				setPartnerRealRemaining({});
			}
		} else {
			console.log("Напарника не обрано, очищаю стейти");
			setPartnerRemainingStart({});
			setPartnerRealRemaining({});
		}
		console.log("=== КІНЕЦЬ ПЕРЕВІРКИ ===");
	};

	const handleMonthChange = (month) => {
		setSelectedMonth(month);
		setSelectedSnapshot('');
		setFullArchive(null);
		if (!month) {
			setAvailableSnapshots([]);
			return;
		}
		firebase.database().ref(`archive/${month}`).once('value', snapshot => {
			const data = snapshot.val();
			if (data) setAvailableSnapshots(Object.keys(data).sort().reverse());
		});
	};

	const handleSnapshotChange = (snapshotId) => {
		setSelectedSnapshot(snapshotId);
		if (!snapshotId) {
			setFullArchive(null);
			return;
		}
		firebase.database().ref(`archive/${selectedMonth}/${snapshotId}`).once('value', snapshot => {
			setFullArchive(snapshot.val());
		});
	};

	// 1. Завантаження списку доступних місяців з архіву (раз при завантаженні)
	useEffect(() => {
		firebase.database().ref('archive').once('value', snapshot => {
			const data = snapshot.val();
			if (data) setMonths(Object.keys(data).sort().reverse());
		});
	}, []);

	// 2. Налаштування адмінів (працює завжди)
	useEffect(() => {
		const ref = firebase.database().ref('settings/admins');
		ref.on('value', snapshot => { setAdmins(snapshot.val() || {}); });
		return () => ref.off();
	}, []);

	// 3. Синхронізація ID товарів (Live-версія)
	useEffect(() => {
		const settingsRef = firebase.database().ref('settings');

		const initialProducts = [104, 123, 121, 122, 120, 119, 103, 124, 118, 117, 125, 132, 126, 108, 116, 112, 109, 114, 113, 115, 110, 111, 130, 129, 131, 128, 150, 153, 152, 151, 149, 148, 147, 156, 157, 158, 159, 160, 161];
		const initialClients = [7, 128, 129, 130, 136, 139, 140, 143, 150, 151, 153, 155, 156, 160, 161];
		const initialObjectAgreements = [
			"Об'єкт: Медової печери 39б",
			"Об'єкт: Пасічна 62б",
			"Об'єкт: Пасічна 62в",
			"Об'єкт: Горішня",
			"Об'єкт: Соняшникова-Аурум",
			"Об'єкт: Вернадського 42",
			"Об'єкт: Ткацька 21а",
			"Об'єкт: Ліцей Пасічна 68",
		];

		settingsRef.on('value', (snapshot) => {
			const data = snapshot.val();

			// Якщо немає settings або якогось із полів — записуємо дефолтні значення
			if (
				!snapshot.exists() ||
				!data?.clientsForWorkOrders ||
				!data?.productsForWorkOrders ||
				!data?.objectAgreements
			) {
				settingsRef.update({
					clientsForWorkOrders: data?.clientsForWorkOrders || initialClients,
					productsForWorkOrders: data?.productsForWorkOrders || initialProducts,
					objectAgreements: data?.objectAgreements || initialObjectAgreements,
				});
			}

			if (data) {
				if (data.productsForWorkOrders) {
					setLiveDynamicProductIds(data.productsForWorkOrders);
				}
				if (data.clientsForWorkOrders) {
					setLiveDynamicUserIds(data.clientsForWorkOrders);
				}
				if (data.objectAgreements) {
					// У Firebase масив може повернутися як масив або як об'єкт (наприклад, { 0: "...", 1: "..." })
					const normalizedAgreements = Array.isArray(data.objectAgreements)
						? data.objectAgreements
						: Object.values(data.objectAgreements);
					setObjectAgreements(normalizedAgreements);
				}
			}
		});

		return () => settingsRef.off();
	}, []);

	// 4. Ініціалізація вибраного користувача
	useEffect(() => {
		// Коментар: Визначаємо, чи є користувач адміном
		const isAdmin = isAdminFullAccess || isAdminUsedMaterials;

		if (isAdmin) {
			// Коментар: Адміну відновлюємо останнього обраного клієнта з пам'яті
			const savedId = window.localStorage.getItem('idSelectedCustomer');
			if (savedId) {
				setSelectedUser(savedId);
			}
		} else {
			// Коментар: Звичайному користувачу ЗАВЖДИ ставимо його власний ID
			setSelectedUser(idThisCustomers);
			// Коментар: Також оновлюємо localStorage, щоб там був актуальний ID
			window.localStorage.setItem('idSelectedCustomer', idThisCustomers);
		}
	}, [idThisCustomers, isAdminFullAccess, isAdminUsedMaterials]);

	// 5. ОСНОВНЕ ЗАВАНТАЖЕННЯ ДАНИХ (З перевіркою архіву)
	useEffect(() => {
		// ЯКЩО МИ В АРХІВІ — ЗУПИНЯЄМО ЗАВАНТАЖЕННЯ ЖИВИХ ДАНИХ
		if (isArchiveMode) return;

		if (hasAccount && selectedUser) {
			fetchInvoices(selectedUser);
			fetchInvoicesReturn(selectedUser);
			fetchInvoicesSummary(selectedUser);
			fetchInvoicesSummaryReturn(selectedUser);
			fetchOrderNotifications(selectedUser);
			fetchUsedMaterials(selectedUser);
			fetchUsedMaterialsHistoryAction(selectedUser);
		}
	}, [
		selectedUser,
		hasAccount,
		isArchiveMode, // Важливо додати в залежності
		fetchInvoices,
		fetchInvoicesReturn,
		fetchInvoicesSummary,
		fetchInvoicesSummaryReturn,
		fetchOrderNotifications,
		fetchUsedMaterials,
		fetchUsedMaterialsHistoryAction
	]);

	const currentDate = new Date().toLocaleString('uk-UA', {
		day: '2-digit',
		month: '2-digit',
		year: 'numeric',
		hour: '2-digit',
		minute: '2-digit'
	});

	const handleOrderDetails = async (notification) => {
		const customerId = notification.customerId;
		const orderId = notification.orderId;
		const isReturn = notification.type === 'return';

		console.log("--- ПОЧАТОК ПОШУКУ ЗАМОВЛЕННЯ ---");

		try {
			let orderData = null;

			// 1. ВИЗНАЧЕННЯ ДЖЕРЕЛА ДАНИХ (Архів або Live)
			if (isArchiveMode && fullArchive) {
				console.log("Режим АРХІВУ: пошук в локальному стейті...");

				// ЗМІНА: Визначаємо назву гілки в архіві
				const archiveFolder = isReturn ? 'invoicesReturnHistory' : 'invoicesHistory';

				// Отримуємо дані з об'єкта архіву (без запиту до Firebase)
				const archiveBranch = fullArchive[archiveFolder] || {};
				const customerOrders = archiveBranch[customerId] || {};
				orderData = customerOrders[orderId];

				console.log(`Дані знайдено в архіві (${archiveFolder}):`, orderData);
			} else {
				console.log("Режим LIVE: запит до Firebase...");

				// Гілки в основній базі (як і було)
				const liveFolder = isReturn ? 'invoicesReturn' : 'invoices';
				const path = `${liveFolder}/${customerId}/${orderId}`;

				const snapshot = await firebase.database().ref(path).once('value');
				orderData = snapshot.val();

				console.log(`Дані отримано з Firebase (${liveFolder}):`, orderData);
			}

			// 2. ПЕРЕВІРКА НАЯВНОСТІ ДАНИХ
			if (!orderData) {
				console.error("Замовлення не знайдено.");
				alert(`Замовлення #${orderId} не знайдено в ${isArchiveMode ? 'архіві' : 'базі'}.`);
				return;
			}

			// 3. ФОРМУВАННЯ СПИСКУ ТОВАРІВ (Без змін)
			const items = orderData.items || orderData.cart || [];
			const itemsText = items.map((item, index) => {
				const name = item.name || `Товар ID:${item.productId || item.id}`;
				const itemNote = item.comment ? ` 📝 [Примітка: ${item.comment}]` : '';
				return `• ${name}: ${item.quantity} ${item.units || 'шт.'}${itemNote}`;
			}).join('\n');

			// 4. ФОРМУВАННЯ КОМЕНТАРЯ (Без змін)
			const rawComment = orderData.orderComment || orderData.comment || orderData.msg || "";
			const generalComment = rawComment ? `\n\n💬 КОМЕНТАР: ${rawComment}\n` : '';

			// 5. ПОШУК ІМЕНІ КЛІЄНТА (Без змін)
			let clientName = "ID " + customerId;
			if (typeof customers !== 'undefined') {
				const customer = customers.find(c => String(c.id) === String(customerId));
				if (customer) clientName = customer.name;
			}

			// 6. ФІНАЛЬНИЙ ТЕКСТ ТА ВІДОБРАЖЕННЯ (Стилі збережено)
			const titlePrefix = isReturn ? "ПОВЕРНЕННЯ" : "замовлення";
			const fullMessage = `📦 Деталі ${titlePrefix} #${orderId}\n` +
				`👤 Клієнт: ${clientName}\n` +
				`📅 Дата: ${orderData.date || notification.date}\n` +
				`✅ Статус: ${orderData.status || 'Виконано'}\n` +
				generalComment +
				`--------------------------\n` +
				`${itemsText}`;

			const isPrint = window.confirm("Оберіть дію:\n\n✅ OK — Перегляд\n❌ Скасувати — ДРУК");

			if (isPrint) {
				alert(fullMessage);
				return;
			}

			const newWindow = window.open("", "_blank", "width=800,height=750");
			if (newWindow) {
				newWindow.document.write(`
            <html>
                <head>
                    <title>${isReturn ? 'Повернення' : 'Замовлення'} #${orderId}</title>
                    <style>
                        body { padding: 40px; font-family: 'Segoe UI', sans-serif; background: #f0f2f5; color: #333; }
                        .invoice-card { background: white; padding: 30px; border-radius: 12px; box-shadow: 0 4px 15px rgba(0,0,0,0.1); max-width: 600px; margin: 0 auto; }
                        pre { white-space: pre-wrap; font-family: inherit; font-size: 15px; line-height: 1.6; background: #fafafa; padding: 20px; border: 1px solid #eee; border-radius: 8px; }
                        .btn-group { margin-top: 25px; display: flex; gap: 10px; justify-content: flex-end; }
                        button { padding: 12px 25px; border: none; border-radius: 8px; cursor: pointer; font-weight: bold; }
                        .print-btn { background: #007bff; color: white; }
                        .close-btn { background: #6c757d; color: white; }
                        .header-title { margin-top:0; color:${isReturn ? '#dc3545' : '#007bff'}; }
                    </style>
                </head>
                <body>
                    <div class="invoice-card">
                        <h2 class="header-title">📄 Детальна накладна ${isReturn ? '(Повернення)' : ''}</h2>
                        <pre>${fullMessage}</pre>
                        <div class="btn-group">
                            <button class="print-btn" onclick="window.print()">🖨️ Друк</button>
                            <button class="close-btn" onclick="window.close()">Закрити</button>
                        </div>
                    </div>
                </body>
            </html>
            `);
				newWindow.document.close();
			}

		} catch (error) {
			console.error("КРИТИЧНА ПОМИЛКА:", error);
			alert("Сталася помилка при завантаженні даних.");
		}
	};

	const handlePrintOrderTable = (filteredInvoices, name) => {
		const now = new Date();
		const currentFullDate = now.toLocaleString('uk-UA');

		// Формуємо рядки таблиці
		const tableRowsHtml = filteredInvoices.map((invoice) => {
			const isReturn = invoice.type === 'return';
			// Оскільки в JSON items — це масив, використовуємо його напряму
			const itemsArray = Array.isArray(invoice.items) ? invoice.items : [];
			const orderComment = invoice.orderComment || invoice.comment || "";

			// Розраховуємо rowspan: кількість товарів + 1 (якщо є загальний коментар)
			const totalRows = itemsArray.length + (orderComment ? 1 : 0);

			const itemsHtml = itemsArray.map((item, itemIndex) => {
				const itemNote = item.comment
					? `<div style="color: #d35400; font-size: 11px; margin-top: 2px; font-weight: bold;">📝 ${item.comment}</div>`
					: '';

				// Якщо тип 'return', додаємо мінус до кількості
				const displayQuantity = isReturn ? `-${item.quantity}` : item.quantity;
				const quantityStyle = isReturn ? 'color: red; font-weight: bold;' : '';

				return `
                <tr style="${isReturn ? 'background-color: #fff5f5;' : ''}">
                    ${itemIndex === 0 ? `
                        <td rowspan="${totalRows}" style="vertical-align: top; font-weight: bold; border: 1px solid #999;">
                            ${isReturn ? '<span style="color: red;">↩ </span>' : ''}${invoice.idOrderHistory}
                        </td>` : ''}
                    <td style="border: 1px solid #999;">
                        <div style="font-weight: 500;">${item.name}</div>
                        ${itemNote}
                    </td>
                    <td style="text-align: right; border: 1px solid #999; ${quantityStyle}">
                        ${displayQuantity} ${item.units}
                    </td>
                    ${itemIndex === 0 ? `
                        <td rowspan="${totalRows}" style="vertical-align: top; font-size: 12px; border: 1px solid #999;">
                            ${invoice.date}
                        </td>` : ''}
                </tr>
            `;
			}).join('');

			const commentRowHtml = orderComment
				? `<tr style="${isReturn ? 'background-color: #fff5f5;' : ''}">
                <td colspan="2" style="background-color: #fff9db; color: #856404; font-size: 12px; padding: 5px 8px; border: 1px solid #999;">
                    <b>💬 Коментар:</b> ${orderComment}
                </td>
               </tr>`
				: '';

			return itemsHtml + commentRowHtml;
		}).join('');

		const newWindow = window.open("", "_blank", "width=900,height=800");
		if (newWindow) {
			newWindow.document.write(`
            <html>
                <head>
                    <title>Друк: ${name}</title>
                    <style>
                        body { font-family: sans-serif; padding: 20px; }
                        table { width: 100%; border-collapse: collapse; }
                        th, td { border: 1px solid #999; padding: 8px; text-align: left; }
                        th { background-color: #f2f2f2; }
                        @media print { tr td { -webkit-print-color-adjust: exact; } }
                    </style>
                </head>
                <body>
                    <h2>📑 Звіт по замовленням та поверненням</h2>
                    <p>Клієнт: <b>${name}</b></p>
                    <table>
                        <thead>
                            <tr>
                                <th>ID</th>
                                <th>Товар</th>
                                <th style="text-align: right;">Кількість</th>
                                <th>Дата</th>
                            </tr>
                        </thead>
                        <tbody>${tableRowsHtml}</tbody>
                    </table>
                </body>
            </html>
        `);
			newWindow.document.close();
		}
	};

	const handleExportOrderToCSV = (filteredInvoices, clientName) => {
		if (!filteredInvoices || filteredInvoices.length === 0) return alert("Немає даних");

		const header = ["ID", "Тип", "Товар", "Кількість", "Одиниці", "Дата", "Коментар"].join(";");

		const rows = filteredInvoices.flatMap(invoice => {
			const isReturn = invoice.type === 'return';
			const itemsArray = Array.isArray(invoice.items) ? invoice.items : [];
			const orderComment = (invoice.orderComment || invoice.comment || "").replace(/;/g, ',');

			return itemsArray.map(item => {
				const quantity = isReturn ? `-${item.quantity}` : item.quantity;
				const typeLabel = isReturn ? "Повернення" : "Замовлення";

				return [
					invoice.idOrderHistory,
					typeLabel,
					`"${item.name}"`,
					quantity,
					`"${item.units}"`,
					`"${invoice.date}"`,
					`"${item.comment || orderComment}"`
				].join(";");
			});
		});

		const csvContent = "\uFEFF" + [header, ...rows].join("\n");
		const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
		const link = document.createElement("a");
		link.href = URL.createObjectURL(blob);
		link.download = `Orders_${clientName}_${new Date().toLocaleDateString()}.csv`;
		link.click();
	};

	const handlePrintStock = (stockData) => {
		const currentDate = new Date().toLocaleString('uk-UA');
		const filteredStock = (stockData || []).filter(s => !!s.visibleproduct);

		const tableRowsHtml = filteredStock.map((s) => `
				<tr tr >
            <td>${s.name}</td>
            <td style="text-align: right;">${s.quantity} ${s.units}</td>
        </tr >
	`).join('');

		const newWindow = window.open("", "_blank", "width=800,height=600");
		if (newWindow) {
			newWindow.document.write(`
	<html html >
                <head>
                    <title>Залишки на складі:</title>
                    <style>
                        body { font-family: sans-serif; padding: 20px; }
                        .header-info { display: flex; justify-content: space-between; align-items: baseline; border-bottom: 2px solid #333; margin-bottom: 20px; }
                        table { width: 100%; border-collapse: collapse; }
                        th, td { border: 1px solid #999; padding: 10px; text-align: left; }
                        th { background-color: #f2f2f2; }
                        .footer-date { margin-top: 15px; font-size: 12px; color: #555; text-align: right; }
                        @media print { .no-print { display: none; } }
                    </style>
                </head>
                <body>
                    <div class="header-info">
                        <h3>📦 Залишки на складі:</h3>
                        <span>Дата: ${currentDate}</span>
                    </div>
                    <table>
                        <thead><tr><th>Назва товару</th><th style="text-align: right;">Кількість</th></tr></thead>
                        <tbody>${tableRowsHtml}</tbody>
                    </table>
                    <p class="footer-date">Звіт сформовано автоматично: ${currentDate}</p>
                    <div class="no-print" style="text-align: center; margin-top: 20px;">
                        <button onclick="window.print()" style="padding: 10px 20px; background: #fb8c00; color: white; border: none; border-radius: 4px; cursor: pointer;">🖨️ Друкувати</button>
                    </div>
                </body>
            </html >
	`);
			newWindow.document.close();
		}
	};

	const handleExportStockToCSV = (stockData) => {
		if (!stockData || stockData.length === 0) {
			alert("Немає даних для експорту");
			return;
		}

		const header = ["Товар", "Кількість", "Одиниці"].join(";");
		const rows = stockData
			.filter(s => !!s.visibleproduct)
			.map(s => {
				const name = s.name ? s.name.toString().replace(/"/g, '""') : "Без назви";
				return `"${name}";"${s.quantity || 0}";"${s.units || ""}"`;
			});

		const csvContent = [header, ...rows].join("\n");
		const blob = new Blob(["\ufeff", csvContent], { type: 'text/csv;charset=utf-8;' });
		const url = URL.createObjectURL(blob);

		const link = document.createElement("a");
		const dateStr = new Date().toLocaleDateString('uk-UA').replace(/\//g, '.');
		link.setAttribute("href", URL.createObjectURL(blob));
		// Тепер назва буде: Stock_xx.xx.xxxx.csv
		link.setAttribute("download", `Stock_${dateStr}.csv`);
		link.click();
	};

	//Допоміжна функція для друку (щоб не дублювати HTML-код)

	const renderPrintWindow = (title, tableRows, date) => {
		const newWindow = window.open("", "_blank", "width=800,height=600");
		if (!newWindow) return;
		newWindow.document.write(`
        <html>
            <head>
                <title>${title}</title>
                <style>
                    body { font-family: sans-serif; padding: 20px; }
                    .header-info { display: flex; justify-content: space-between; border-bottom: 2px solid #333; margin-bottom: 20px; }
                    table { width: 100%; border-collapse: collapse; }
                    th, td { border: 1px solid #999; padding: 10px; text-align: left; }
                    th { background-color: #f2f2f2; }
                    .footer-date { margin-top: 15px; font-size: 12px; text-align: right; }
                    @media print { .no-print { display: none; } }
                </style>
            </head>
            <body>
                <div class="header-info"><h2>${title}</h2><span>${date}</span></div>
                <table>
                    <thead><tr><th>Назва товару</th><th style="text-align: right;">Кількість</th></tr></thead>
                    <tbody>${tableRows}</tbody>
                </table>
                <p class="footer-date">Сформовано: ${date}</p>
                <div class="no-print" style="text-align: center; margin-top: 20px;">
                    <button onclick="window.print()" style="padding: 10px 20px; background: #fb8c00; color: white; border: none; cursor: pointer;">Друк</button>
                </div>
            </body>
        </html>
    `);
		newWindow.document.close();
	};

	//Функції для "Загальна кількість взятих товарів" (invoicesSummary)

	const handleExportInvoicesSummaryToCSV = (combinedSummary, userName) => {
		if (!combinedSummary || combinedSummary.length === 0) {
			return alert("Немає даних для експорту");
		}

		// Оновлений заголовок CSV
		const header = ["Товар", "Взято", "Повернуто", "Залишок", "Одиниці"].join(";");

		const rows = combinedSummary.map(item => {
			const name = item.name ? item.name.toString().replace(/"/g, '""') : "Без назви";
			const taken = item.totalQuantity || 0;
			const returned = item.returned || 0;
			const remains = item.remains || 0;
			const units = item.units || "";

			return `"${name}";"${taken}";"${returned}";"${remains}";"${units}"`;
		});

		const csvContent = "\uFEFF" + [header, ...rows].join("\n");
		const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
		const link = document.createElement("a");

		const safeName = (userName || "Report").replace(/\s+/g, '_');
		const dateStr = new Date().toLocaleDateString('uk-UA').replace(/\//g, '.');

		link.setAttribute("href", URL.createObjectURL(blob));
		link.setAttribute("download", `Summary_Report_${safeName}_${dateStr}.csv`);
		link.click();
	};

	const handlePrintInvoicesSummary = (combinedSummary, userName) => {
		if (!combinedSummary || combinedSummary.length === 0) {
			alert("Немає даних для друку");
			return;
		}

		const currentDate = new Date().toLocaleString('uk-UA');

		// Формуємо шапку таблиці
		const tableHeaderHtml = `
        <thead>
            <tr>
                <th style="border: 1px solid #ccc; padding: 8px; text-align: left;">Товари</th>
                <th style="border: 1px solid #ccc; padding: 8px; text-align: right;">Взято</th>
                <th style="border: 1px solid #ccc; padding: 8px; text-align: right;">Поверн.</th>
                <th style="border: 1px solid #ccc; padding: 8px; text-align: right;">Залишок</th>
            </tr>
        </thead>
    `;

		// Формуємо рядки
		const tableRowsHtml = combinedSummary.map((item) => `
        <tr>
            <td style="border: 1px solid #ccc; padding: 8px;">${item.name || `ID ${item.productId}`}</td>
            <td style="border: 1px solid #ccc; padding: 8px; text-align: right;">
                ${item.totalQuantity} ${item.units}
            </td>
            <td style="border: 1px solid #ccc; padding: 8px; text-align: right; color: #e74c3c;">
                ${item.returned > 0 ? `-${item.returned}` : '0'} ${item.units}
            </td>
            <td style="border: 1px solid #ccc; padding: 8px; text-align: right; font-weight: bold; color: #27ae60;">
                ${item.remains} ${item.units}
            </td>
        </tr>
    `).join('');

		const fullTableHtml = `<table style="width: 100%; border-collapse: collapse;">${tableHeaderHtml}<tbody>${tableRowsHtml}</tbody></table>`;

		renderPrintWindow(`Звіт по товарах: ${userName}`, fullTableHtml, currentDate);
	};

	const selectedCustomerObj = customers.find(c => String(c.id) === String(selectedUser));
	const finalName = selectedCustomerObj ? selectedCustomerObj.name : "Клієнт";

	const allInvoice = useMemo(() => {
		// Виносимо парсер, щоб не створювати його в циклі сортування
		const getTimestamp = (dateStr) => {
			if (!dateStr || typeof dateStr !== 'string') return 0;
			// Регулярний вираз, який розуміє і "/" і "." як роздільники дати
			const parts = dateStr.match(/(\d{2}):(\d{2}), (\d{2})[./](\d{2})[./](\d{4})/);
			if (!parts) return 0;

			const [, hh, mm, dd, month, yyyy] = parts;
			// Місяці в JS Date починаються з 0 (січень = 0)
			return new Date(yyyy, month - 1, dd, hh, mm).getTime();
		};

		const normal = (Array.isArray(invoices) ? invoices : []).map(inv => ({
			...inv,
			type: 'normal',
			computedId: String(inv.customerId || selectedUser)
		}));

		const returns = (Array.isArray(invoicesReturn) ? invoicesReturn : []).map(inv => ({
			...inv,
			type: 'return',
			computedId: String(inv.customerId || selectedUser)
		}));

		return [...normal, ...returns].sort((a, b) => {
			const timeA = getTimestamp(a.date);
			const timeB = getTimestamp(b.date);
			return timeB - timeA; // Нові замовлення будуть першими
		});
	}, [invoices, invoicesReturn, selectedUser]);

	const combinedSummary = useMemo(() => {
		// 1. Збираємо всі унікальні productId з обох масивів
		const allProductIds = Array.from(new Set([
			...(invoicesSummary || []).map(i => i.productId),
			...(invoicesSummaryReturn || []).map(i => i.productId)
		]));

		// 2. Створюємо карти для швидкого доступу
		const takenMap = (invoicesSummary || []).reduce((acc, item) => {
			acc[item.productId] = item;
			return acc;
		}, {});

		const returnsMap = (invoicesSummaryReturn || []).reduce((acc, item) => {
			acc[item.productId] = item;
			return acc;
		}, {});

		// 3. Будуємо підсумковий масив на основі всіх знайдених ID
		return allProductIds.map(pid => {
			const takenItem = takenMap[pid];
			const returnedItem = returnsMap[pid];

			// Беремо назву та одиниці виміру з того масиву, де вони є
			const name = takenItem?.name || returnedItem?.name || 'Невідомий товар';
			const units = takenItem?.units || returnedItem?.units || '';
			const totalQuantity = takenItem?.totalQuantity || 0;
			const returned = returnedItem?.totalQuantity || 0;

			return {
				productId: pid,
				name: name,
				units: units,
				totalQuantity: totalQuantity,
				returned: returned,
				remains: totalQuantity - returned
			};
		});
	}, [invoicesSummary, invoicesSummaryReturn]);
	console.log("Archive report data:", { invoicesSummary, dynamicProductIds, remainingMaterialsStart })

	console.log('DEBUG: remainingMaterialsStart content:', remainingMaterialsStart);
	// 1. Використовуємо currentStock замість stock. 
	// Він уже містить правильні цифри (112 замість 110), якщо ми в архіві.
	const displayStock = currentStock || [];
	const visibleStock = displayStock.filter(s => !!s.visibleproduct);
	// Визначаємо, що саме показувати як дату
	const displayDate = isArchiveMode && selectedSnapshot
		? selectedSnapshot.replace('_', ' о ') // Якщо архів і вибрано час — форматуємо його
		: new Date().toLocaleDateString('uk-UA'); // Якщо Live — показуємо сьогоднішню дату

	const archiveStatus = (
		<div className={classes.dateText} style={{ display: 'block', width: '100%', marginTop: '8px' }}>
			{isArchiveMode ? (
				<>
					<span style={{
						color: '#ff4d4d',
						fontWeight: '900',
						textShadow: '0.5px 0.5px 2px rgba(255,0,0,0.2)',
						letterSpacing: '0.5px',
						textTransform: 'uppercase'
					}}>Архів</span> від:
				</>
			) : (
				'📅 Дата: '
			)}
			<strong> {displayDate}</strong>
		</div>
	);

	// 1. Визначимо пари напарників (можна винести за межі компонента)
	const partnerPairs = {
		7: 143,
		143: 7,
		129: 153,
		153: 129,
		136: 150,
		150: 136,
		140: 161,
		161: 140
	};

	return (
		<div className={classes.wrapper}>
			<div style={{
				display: 'flex',
				gap: '15px',
				padding: '20px',
				marginTop: '15px',
				borderRadius: '16px',
				flexWrap: 'wrap',
				alignItems: 'flex-end',
				transition: 'all 0.4s ease',
				// Динамічний фон: Синій для Live, Зелений для Архіву
				background: isArchiveMode
					? 'linear-gradient(135deg, #2c3e50 0%, #4ca1af 100%)' // Тепер сіро-синій в Архіві
					: 'linear-gradient(135deg, #1e5d3b 0%, #27ae60 100%)', // Тепер зелений в Live

				boxShadow: isArchiveMode
					? '0 8px 20px rgba(44, 62, 80, 0.2)' // Тінь для Архіву
					: '0 8px 20px rgba(39, 174, 96, 0.3)', // Тінь для Live
				border: '1px solid rgba(255,255,255,0.1)',
			}}>

				{/* 1. БЛОК ВИБОРУ ОТРИМУВАЧА (Тільки для адміна) */}

				<div style={{ flex: '1.5', minWidth: '250px' }}>
					<label className={classes.label} style={{
						color: 'rgba(255, 255, 255, 0.9)',
						fontSize: '11px',
						fontWeight: 'bold',
						textTransform: 'uppercase',
						letterSpacing: '0.8px',
						marginBottom: '7px',
						display: 'block'
					}}>
						👤 Виберіть отримувача:
					</label>
					<select
						className={classes.select}
						value={selectedUser}
						onChange={handleCustomerChange}
						style={{
							width: '100%',
							height: '38px',
							borderRadius: '8px',
							border: 'none',
							backgroundColor: 'rgba(255, 255, 255, 0.95)',
							padding: '0 10px',
							fontWeight: '600',
							color: '#2c3e50',
							fontSize: '13px',
							boxShadow: '0 2px 4px rgba(0,0,0,0.1)'
						}}
					>
						<option value="">--Choose customer--</option>
						{customers
							.filter(c => {
								const isAdmin = isAdminFullAccess || isAdminUsedMaterials;
								const currentUserId = Number(idThisCustomers);
								const targetId = Number(c.id);

								// 1. Умова для АДМІНА (бачить усіх майстрів)
								if (isAdmin) {
									return (targetId === 7 || targetId > 127) && c.name !== "Шановний клієнт";
								}

								// 2. Умова для ЗВИЧАЙНОГО ЮЗЕРА:
								// Він бачить себе
								if (targetId === currentUserId) return true;

								// І бачить напарника згідно з вашим списком:
								const partners = {
									7: 143, 143: 7,
									129: 153, 153: 129,
									136: 150, 150: 136,
									140: 161, 161: 140,
									160: 161
								};

								if (partners[currentUserId] === targetId) return true;

								// Всі інші ID для цього юзера будуть приховані
								return false;
							})
							.map(c => (
								<option key={c.id} value={c.id}>
									{c.name} (id: {c.id})
								</option>
							))
						}
					</select>
				</div>


				{isAdminUsedMaterials && (
					<>
						{/* 2. БЛОК МІСЯЦЯ АРХІВУ */}
						<div style={{ flex: 1, minWidth: '160px' }}>
							<label className={classes.label} style={{
								color: 'rgba(255, 255, 255, 0.9)',
								fontSize: '11px',
								fontWeight: 'bold',
								textTransform: 'uppercase',
								letterSpacing: '0.8px',
								marginBottom: '7px',
								display: 'block'
							}}>
								📅 Місяць архіву:
							</label>
							<select
								value={selectedMonth}
								onChange={(e) => handleMonthChange(e.target.value)}
								className={classes.select}
								style={{
									width: '100%',
									height: '38px',
									borderRadius: '8px',
									border: 'none',
									backgroundColor: 'rgba(255, 255, 255, 0.95)',
									padding: '0 10px',
									fontWeight: '600',
									color: '#2c3e50',
									fontSize: '13px',
									boxShadow: '0 2px 4px rgba(0,0,0,0.1)'
								}}
							>
								<option value="">-- Поточні дані (Live) --</option>
								{months.map(m => <option key={m} value={m}>{m}</option>)}
							</select>
						</div>

						{/* 3. БЛОК ТОЧКИ ЗБЕРЕЖЕННЯ */}
						<div style={{ flex: 1, minWidth: '160px' }}>
							<label className={classes.label} style={{
								color: 'rgba(255, 255, 255, 0.9)',
								fontSize: '11px',
								fontWeight: 'bold',
								textTransform: 'uppercase',
								letterSpacing: '0.8px',
								marginBottom: '7px',
								display: 'block'
							}}>
								🕒 Точка збереження:
							</label>
							<select
								value={selectedSnapshot}
								onChange={(e) => handleSnapshotChange(e.target.value)}
								className={classes.select}
								disabled={!availableSnapshots.length}
								style={{
									width: '100%',
									height: '38px',
									borderRadius: '8px',
									border: 'none',
									backgroundColor: availableSnapshots.length ? 'rgba(255, 255, 255, 0.95)' : 'rgba(255, 255, 255, 0.5)',
									padding: '0 10px',
									fontWeight: '600',
									color: '#2c3e50',
									fontSize: '13px',
									boxShadow: '0 2px 4px rgba(0,0,0,0.1)',
									cursor: availableSnapshots.length ? 'pointer' : 'not-allowed'
								}}
							>
								<option value="">-- Оберіть час --</option>
								{availableSnapshots.map(s => (
									<option key={s} value={s}>{s.replace('_', ' о ')}</option>
								))}
							</select>
						</div>
					</>
				)}


				{/* 4. КНОПКА ПОВЕРНЕННЯ */}
				{isArchiveMode && (
					<button
						onClick={() => { setFullArchive(null); setSelectedSnapshot(''); setSelectedMonth(''); }}
						style={{
							height: '38px',
							padding: '0 20px',
							cursor: 'pointer',
							borderRadius: '8px',
							border: 'none',
							backgroundColor: '#ff4757',
							color: '#fff',
							fontWeight: 'bold',
							fontSize: '12px',
							boxShadow: '0 4px 10px rgba(255, 71, 87, 0.3)',
							transition: 'all 0.2s',
							display: 'flex',
							alignItems: 'center',
							gap: '8px',
							whiteSpace: 'nowrap'
						}}
						onMouseOver={(e) => e.currentTarget.style.transform = 'translateY(-2px)'}
						onMouseOut={(e) => e.currentTarget.style.transform = 'translateY(0)'}
					>
						Повернутись до Live
					</button>
				)}
			</div>

			{isAdminUsedMaterials && notifications.length > 0 && (
				<div className={classes.notificationsBlock} style={{ marginBottom: '20px' }}>
					<button
						className={classes.btnToggle}
						onClick={() => setVisibleTables(prev => ({ ...prev, notifications: !prev.notifications }))}
						style={{
							marginBottom: visibleTables.notifications ? '15px' : '0'
						}}
					>
						<span style={{ display: 'flex', alignItems: 'center' }}>
							{visibleTables.notifications ? (
								<>
									<span className={classes.arrowRed}>▲</span>
									<span>Приховати активні сповіщення</span>
								</>
							) : (
								<>
									<span className={classes.arrowGreen}>▼</span>
									<span>Показати активні сповіщення</span>
								</>
							)}
						</span>
						<span style={{ fontSize: '0.9em', opacity: 0.9, marginLeft: 'auto' }}>
							({notifications.length})
						</span>
					</button>
					{visibleTables.notifications && (
						<div className={classes.notificationsContent}>
							<div className={classes.notificationsHeader}>
								<h3>
									🔔 Підтверджені замовлення / повернення
									{archiveStatus}
								</h3>

								{/* Кнопка "Очистити" з'являється тільки в Live-режимі */}
								{!isArchiveMode && (
									<button
										className={classes.clearBtn}
										onClick={() => { if (window.confirm("Очистити всі?")) clearNotifications(isAdminInvoices ? null : selectedUser); }}
									>
										❌ Очистити всі
									</button>
								)}
							</div>

							<div className={classes.notificationsList}>
								{notifications
									// Додаємо сортування перед рендером
									.sort((a, b) => {
										const idA = parseInt(a.orderId || a.id || 0, 10);
										const idB = parseInt(b.orderId || b.id || 0, 10);
										return idB - idA; // Від більшого до меншого
									})
									.map((n, i) => {
										const isReturn = n.type === 'return';

										// Визначаємо поля (враховуючи різницю між Live та Архівною структурою)
										const orderId = n.orderId || n.id || '---';
										const customerId = n.customerId || n.userId || '---';
										const date = n.date || n.createdAt || '---';

										return (
											<div
												key={`${orderId}_${i}`}
												className={`${classes.notificationItem} ${isReturn ? classes.returnType : ''}`}
											>
												<div
													onClick={() => handleOrderDetails({ ...n, orderId, customerId })}
													style={{ cursor: 'pointer', flex: 1 }}
													title="Натисніть, щоб побачити деталі"
												>
													<strong>
														{isReturn ? '↩️ Повернення' : '📦 Замовлення'} #{orderId}
													</strong>
													<div className={classes.meta}>
														👤 {customerId} ({customers.find(c => String(c.id) === String(customerId))?.name || 'Клієнт'}) | 📅 {date}
													</div>
												</div>

												{/* Кошик з'являється тільки в Live-режимі (як і було) */}
												{!isArchiveMode && (
													<button
														className={classes.deleteBtn}
														onClick={() => { if (window.confirm("Видалити сповіщення?")) deleteNotification(n); }}
													>
														🗑
													</button>
												)}
											</div>
										);
									})}
							</div>
						</div>
					)}
				</div>

			)}

			{isAdminUsedMaterials && (
				<div style={{
					padding: '15px',
					background: '#f8f9fa',
					borderRadius: '10px',
					marginBottom: '20px',
					border: '1px solid #dee2e6',
					boxShadow: '0 2px 4px rgba(0,0,0,0.05)'
				}}>
					<h4 style={{ marginTop: 0, color: '#333' }}>🔍 Глобальний пошук по матеріалу</h4>

					<div style={{
						display: 'flex',
						alignItems: 'center',
						flexWrap: 'wrap',
						gap: '10px'
					}}>
						{/* Випадаючий список */}
						<select
							value={globalSearchTerm}
							onChange={(e) => setGlobalSearchTerm(e.target.value)}
							style={{
								padding: '10px',
								flex: '1 1 300px',
								minWidth: '200px',
								maxWidth: '100%',
								borderRadius: '5px',
								border: '1px solid #ced4da',
								fontSize: '14px',
								outline: 'none',
								height: '42px',
								appearance: 'auto',
								overflowY: 'auto'
							}}
						>
							<option value="">-- Оберіть матеріал зі списку --</option>
							{(stock || [])
								// .filter(product => {
								// 	const pId = String(product.productId || product.id);
								// 	return (dynamicProductIds || []).some(id => String(id) === pId);
								// })
								.sort((a, b) => (a.name || "").localeCompare(b.name || ""))
								.map((product) => (
									<option key={product.productId || product.id} value={product.name}>
										{product.name}
									</option>
								))
							}
						</select>

						{/* Кнопка 1: Замовлення */}
						<button
							onClick={() => handlePrintMaterialGlobalSearch(globalSearchTerm)}
							disabled={!globalSearchTerm || isLoadingAllArchives}
							style={{
								padding: '10px 20px',
								flex: '1 1 200px',
								background: (!globalSearchTerm || isLoadingAllArchives) ? '#ccc' : '#17a2b8',
								color: '#fff',
								border: 'none',
								borderRadius: '5px',
								cursor: (!globalSearchTerm || isLoadingAllArchives) ? 'default' : 'pointer',
								fontWeight: 'bold',
								transition: '0.3s',
								height: '42px',
								whiteSpace: 'nowrap'
							}}
						>
							{isLoadingAllArchives ? "⏳ Завантаження архівів..." : "📦 Пошук в замовленнях"}
						</button>

						{/* Кнопка 2: Списання */}
						<button
							onClick={() => handlePrintUsedMaterialGlobalSearch(globalSearchTerm)}
							disabled={!globalSearchTerm || isLoadingAllArchives}
							style={{
								padding: '10px 20px',
								flex: '1 1 200px',
								background: (!globalSearchTerm || isLoadingAllArchives) ? '#ccc' : '#6c757d',
								color: '#fff',
								border: 'none',
								borderRadius: '5px',
								cursor: (!globalSearchTerm || isLoadingAllArchives) ? 'default' : 'pointer',
								fontWeight: 'bold',
								transition: '0.3s',
								height: '42px',
								whiteSpace: 'nowrap'
							}}
						>
							{isLoadingAllArchives ? "⏳ Завантаження архівів..." : "🔨 Пошук списань (об'єкти)"}
						</button>

						<button
							type="button"
							disabled={isLoadingAllArchives}
							onClick={() => {
								handlePrintObjectsAgreementsReport();
							}}
							style={{
								padding: '10px 20px',
								flex: '1 1 200px',
								background: isLoadingAllArchives ? '#ccc' : '#6c757d',
								color: '#fff',
								border: 'none',
								borderRadius: '5px',
								cursor: isLoadingAllArchives ? 'default' : 'pointer',
								fontWeight: 'bold',
								transition: '0.3s',
								height: '42px',
								whiteSpace: 'nowrap'
							}}
							className={`${classes.ga_btnBase} ${classes.ga_btnGrey}`}
						>
							{isLoadingAllArchives ? "⏳ Завантаження архівів..." : "📋 Звіт по всіх об'єктах"}
						</button>

						{/* Кнопка скидання */}
						{globalSearchTerm && (
							<button
								onClick={() => setGlobalSearchTerm("")}
								style={{
									flex: '1 1 100%',
									textAlign: 'center',
									background: 'none',
									border: 'none',
									color: '#dc3545',
									cursor: 'pointer',
									fontSize: '14px',
									padding: '5px'
								}}
							>
								❌ Скинути
							</button>
						)}
					</div>

					{/* Чекбокс пошуку в LIVE + усіх архівах */}
					<label
						style={{
							display: 'inline-flex',
							alignItems: 'center',
							gap: '6px',
							marginTop: '10px',
							fontSize: '13px',
							cursor: 'pointer',
							color: '#4a5568'
						}}
					>
						<input
							type="checkbox"
							checked={!!isSearchAllArchives}
							onChange={(e) => setIsSearchAllArchives(e.target.checked)}
						/>
						<span>Шукати і в поточних даних, і по всіх архівах (завантажується один раз за сесію)</span>
					</label>
				</div>
			)}

			{selectedUser && (
				<>
					<UsedMaterialsTable
						key={selectedUser} // Коли змінюється ID користувача, компонент перемонтується і всі useState всередині нього скинуться в "" автоматично
						inputRef={agreementInputRef} // Передаємо реф вниз
						selectedUser={selectedUser}
						customers={customers}
						invoices={invoices}
						invoicesReturn={invoicesReturn}
						invoicesSummary={invoicesSummary}
						usedMaterials={usedMaterials}
						usedMaterialsHistory={usedMaterialsHistory}
						allUsedMaterialsHistory={allUsedMaterialsHistory}
						allArchiveUsedMaterialsHistory={allArchiveUsedMaterialsHistory}
						isLoadingAllArchives={isLoadingAllArchives}
						isSearchAllArchives={isSearchAllArchives}
						setIsSearchAllArchives={setIsSearchAllArchives}
						onLoadAllArchives={loadAllArchivesUsedMaterialsHistory}
						fetchUsedMaterials={fetchUsedMaterials}
						addUsedMaterial={addUsedMaterial}
						stock={currentStock}
						fetchUsedMaterialsHistoryAction={fetchUsedMaterialsHistoryAction}
						isAdminFullAccess={isAdminFullAccess}
						isAdminInvoices={isAdminInvoices}
						isAdminUsedMaterials={isAdminUsedMaterials}
						dynamicProductIds={dynamicProductIds} // Передаємо "розумну" змінну (з useMemo)
						dynamicUserIds={dynamicUserIds} // Передаємо "розумну" змінну (з useMemo)
						setLiveDynamicProductIds={setLiveDynamicProductIds} // Передаємо функцію-сеттер
						objectAgreements={objectAgreements}
						setLiveDynamicUserIds={setLiveDynamicUserIds} // Передаємо функцію-сеттер
						isArchiveMode={isArchiveMode}
						isVisible={visibleTables.usedMaterials}
						onToggle={() => toggleTable('usedMaterials')}
						archiveStatus={archiveStatus}
						combinedSummary={combinedSummary}
						remainingMaterialsStart={remainingMaterialsStart}
						fetchRemainingMaterialsStart={fetchRemainingMaterialsStart}
					/>

					{/* Перевірка повного доступу для відображення звіту екіпажу */}
					{selectedUser && (
						<div style={{ marginTop: '30px', padding: '20px', border: '2px solid #17a2b8', borderRadius: '12px', background: '#f8f9fa' }}>
							<label className={classes.label} style={{ color: '#17a2b8', fontWeight: 'bold' }}>
								🤝 Напарник для звіту екіпажу:
							</label>
							<select
								className={classes.select}
								value={partnerUser}
								onChange={(e) => handlePartnerChange(e)}
								style={{ marginLeft: '10px', width: 'auto' }}
							>
								<option value="">-- Без напарника --</option>
								{customers
									.filter(c => {
										const isAdmin = isAdminFullAccess || isAdminUsedMaterials;
										const targetId = Number(c.id);

										// Тепер ми дивимось, хто вибраний у ПЕРШОМУ селекті
										const activeUserId = Number(selectedUser);

										// 1. Не показуємо в списку напарників того, хто вже вибраний як основний юзер
										if (targetId === activeUserId) return false;

										// 2. Умова для АДМІНА (бачить усіх)
										if (isAdmin) {
											return (targetId === 7 || targetId > 127) && c.name !== "Шановний клієнт";
										}

										// 3. Умова для ЗВИЧАЙНОГО ЮЗЕРА:
										const partners = {
											7: 143, 143: 7,
											129: 153, 153: 129,
											136: 150, 150: 136,
											140: 161, 161: 140,
											160: 161
										};

										// ШУКАЄМО "ПАРУ": 
										// Якщо в першому селекті вибрано МЕНЕ (idThisCustomers), то напарник — мій колега.
										// Якщо в першому селекті вибрано КОЛЕГУ, то напарником у списку має випасти Я.
										const myId = Number(idThisCustomers);
										const myPartnerId = partners[myId];

										if (activeUserId === myId) {
											// Якщо вибраний я, показуємо мого напарника
											return targetId === myPartnerId;
										} else if (activeUserId === myPartnerId) {
											// Якщо вибраний напарник, показуємо в списку МЕНЕ
											return targetId === myId;
										}

										return false;
									})
									.map(c => (
										<option key={c.id} value={c.id}>
											{c.name} (id = {c.id})
										</option>
									))
								}
							</select>

							<CrewInventoryReport
								key={`${selectedUser}-${partnerUser}-${selectedSnapshot}`} // Додали snapshot у key для повного скидання стейту при зміні архіву
								mainWorkerId={selectedUser}
								partnerWorkerId={partnerUser}
								// Передаємо підмінені змінні з useMemo:
								stock={currentStock}
								dynamicProductIds={dynamicProductIds}
								invoices={invoices}
								invoicesReturn={invoicesReturn}
								invoicesSummaryReturn={invoicesSummaryReturn}
								invoicesSummary={invoicesSummary}
								usedMaterials={usedMaterials}
								remainingMaterials={remainingMaterials}
								onUpdateRemainingStart={handleUpdateRemainingStart}
								// Нові пропси для логіки архіву:
								isArchiveMode={isArchiveMode}
								remainingMaterialsStart={remainingMaterialsStart}
								partnerRemainingStart={partnerRemainingStart}
								partnerRealRemaining={partnerRealRemaining}
								fetchRemainingMaterialsStart={fetchRemainingMaterialsStart}
								customers={customers}
								isVisible={visibleTables.crewReport}
								onToggle={() => toggleTable('crewReport')}
								isAdminFullAccess={isAdminFullAccess}
								isAdminInvoices={isAdminInvoices}
								isAdminUsedMaterials={isAdminUsedMaterials}
								archiveStatus={archiveStatus}
							/>
						</div>
					)}
				</>
			)}



			<h3 className={classes.sectionTitle}>📑 Замовлення / Повернення: ${finalName} {archiveStatus}</h3>
			<div className={classes.headerActions} style={{ marginBottom: '15px', display: 'flex', gap: '10px' }}>
				<button
					className={classes.btnPrint}
					style={{ padding: '8px 16px', cursor: 'pointer', borderRadius: '4px', border: '1px solid #ccc', background: '#f8f9fa' }}
					onClick={(e) => {
						e.stopPropagation();
						// Фільтруємо allInvoice, щоб залишити тільки замовлення обраного користувача
						const filteredData = allInvoice.filter(inv =>
							String(inv.customerId || inv.computedId) === String(selectedUser)
						);
						handlePrintOrderTable(filteredData, finalName);
					}}
				>
					🖨️ Показати таблиці замовлень / повернень ${finalName}
				</button>

				<button
					className={classes.btnExport}
					style={{ padding: '8px 16px', cursor: 'pointer', borderRadius: '4px', border: '1px solid #ccc', background: '#f8f9fa' }}
					onClick={(e) => {
						e.stopPropagation();
						// Аналогічно фільтруємо перед експортом
						const filteredData = allInvoice.filter(inv =>
							String(inv.customerId || inv.computedId) === String(selectedUser)
						);
						handleExportOrderToCSV(filteredData, finalName);
					}}
				>
					📥 Експорт Excel таблиці замовлень / повернень (CSV) ${finalName}
				</button>
			</div>
			<button
				className={classes.btnToggle}
				onClick={() => setVisibleTables(prev => ({ ...prev, orders: !prev.orders }))}
			>
				<span style={{ display: 'flex', alignItems: 'center' }}>
					{visibleTables.orders ? (
						<>
							<span className={classes.arrowRed}>▲</span>
							<span>Згорнути список замовлень / повернень {finalName}</span>
						</>
					) : (
						<>
							<span className={classes.arrowGreen}>▼</span>
							<span>Розгорнути список замовлень / повернень {finalName}</span>
						</>
					)}
				</span>
			</button>

			{/* TABLE: НАКЛАДНІ */}
			{visibleTables.orders && (
				<table
					className={classes.table}
					style={{ cursor: 'pointer' }}
				>
					<thead>
						<tr>
							<th style={{ width: "12%" }}>ID</th>
							<th style={{ width: "48%" }}>Товари</th>
							<th style={{ width: "20%" }} className={classes.alignRight}>Кі-сть</th>
							<th style={{ width: "20%" }}>Дата</th>
						</tr>
					</thead>
					<tbody>
						{(() => {
							const filtered = allInvoice.filter(inv =>
								String(inv.customerId || inv.computedId) === String(selectedUser)
							);

							if (filtered.length === 0) {
								return (
									<tr>
										<td colSpan="4" style={{ textAlign: 'center', padding: '40px' }}>
											Замовлень не знайдено
										</td>
									</tr>
								);
							}

							return filtered.map((invoice, index) => {
								const isReturn = invoice.type === 'return';
								const itemsArray = Array.isArray(invoice.items)
									? invoice.items
									: (invoice.items ? Object.values(invoice.items) : []);

								const orderComment = invoice.orderComment || invoice.comment || "";
								const rowCount = itemsArray.length; // Кількість рядків з товарами

								return (
									<React.Fragment key={`${invoice.idOrderHistory}-${index}`}>
										{itemsArray.map((item, itemIndex) => {
											const isFirstItem = itemIndex === 0;
											const isLastItem = itemIndex === itemsArray.length - 1;
											const hasNoComment = !orderComment;
											// Лінія розділення внизу останнього товару, якщо немає коментаря
											const isDividerRow = isLastItem && hasNoComment && index !== filtered.length - 1;

											return (
												<tr
													key={`${index}-${itemIndex}`}
													className={`${isDividerRow ? classes.invoiceDivider : ""} ${isReturn ? classes.returnRow : ""}`}
												>
													{/* ID виводимо тільки для першого рядка замовлення */}
													{isFirstItem && (
														<td
															rowSpan={rowCount}
															style={{ fontWeight: 'bold', verticalAlign: 'top' }}
														>
															{isReturn && <span style={{ color: 'red' }}>↩ </span>}
															{invoice.idOrderHistory}
														</td>
													)}

													{/* Товар (завжди) */}
													<td>
														<div style={{ fontWeight: '500' }}>{item.name}</div>
														{item.comment && (
															<div style={{ fontSize: '11px', color: '#d35400', fontWeight: 'bold', marginTop: '2px' }}>
																📝 {item.comment}
															</div>
														)}
													</td>

													{/* Кількість (завжди) */}
													<td className={classes.alignRight}>
														<span style={{ color: isReturn ? 'red' : 'inherit' }}>
															{isReturn ? `-${item.quantity}` : item.quantity}
														</span> {item.units}
													</td>

													{/* Дата виводимо тільки для першого рядка замовлення */}
													{isFirstItem && (
														<td
															rowSpan={rowCount}
															style={{ fontSize: '12px', verticalAlign: 'top' }}
														>
															{invoice.date}
														</td>
													)}
												</tr>
											);
										})}

										{/* Рядок загального коментаря на всю ширину */}
										{orderComment && (
											<tr className={`${index !== filtered.length - 1 ? classes.invoiceDivider : ""} ${isReturn ? classes.returnRow : ""}`}>
												<td colSpan="4" style={{ backgroundColor: '#fff9db', color: '#856404', fontSize: '12px', padding: '6px 10px' }}>
													<b>💬 Коментар:</b> {orderComment}
												</td>
											</tr>
										)}
									</React.Fragment>
								);
							});
						})()}
					</tbody>
				</table>
			)}

			<h3 className={classes.sectionTitle}>📊 Загальна кількість взятих матеріалів: ${finalName} {archiveStatus}</h3>
			<div className={classes.headerActions} style={{ marginBottom: '15px' }}>
				<button
					className={classes.btnPrint}
					onClick={(e) => {
						e.stopPropagation();
						handlePrintInvoicesSummary(combinedSummary, finalName); // Або ваша функція для друку саме цього звіту
					}}
				>
					🖨️ Показати Загальну к-ть матеріалів ${finalName}
				</button>
				<button
					className={classes.btnExport}
					onClick={(e) => {
						e.stopPropagation();
						handleExportInvoicesSummaryToCSV(combinedSummary, finalName);
					}}
				>
					📥 Експорт Excel (CSV) Загальну к-ть матеріалів ${finalName}
				</button>
			</div>
			<button
				className={classes.btnToggle}
				onClick={() => setVisibleTables(prev => ({ ...prev, totalTakenProduct: !prev.totalTakenProduct }))}
			>
				<span style={{ display: 'flex', alignItems: 'center' }}>
					{visibleTables.totalTakenProduct ? (
						<>
							<span className={classes.arrowRed}>▲</span>
							<span>Згорнути загальну кількість використаних матеріалів {finalName}</span>
						</>
					) : (
						<>
							<span className={classes.arrowGreen}>▼</span>
							<span>Розгорнути загальну кількість використаних матеріалів {finalName}</span>
						</>
					)}
				</span>
			</button>
			{visibleTables.totalTakenProduct && (
				<table
					className={classes.table}
					style={{ cursor: 'pointer' }}
				>
					<thead>
						<tr>
							<th>Товари</th>
							<th className={classes.alignRight}>Взято</th>
							<th className={classes.alignRight}>Поверн.</th>
							<th className={classes.alignRight}>Залишок</th>
						</tr>
					</thead>
					<tbody>
						{combinedSummary.map((item, index) => (
							<tr key={item.productId || index}>
								<td>{item.name}</td>
								<td className={classes.alignRight}>
									{item.totalQuantity} {item.units}
								</td>
								<td className={classes.alignRight} style={{ color: '#e74c3c' }}>
									{item.returned > 0 ? `-${item.returned} ${item.units}` : `0 ${item.units}`}
								</td>
								<td className={classes.alignRight} style={{ fontWeight: 'bold', color: '#27ae60' }}>
									{item.remains} {item.units}
								</td>
							</tr>
						))}
					</tbody>
				</table>
			)}

			{
				isAdminInvoices && stock && (
					<>
						{/* Контейнер заголовка */}
						<div style={{
							display: 'flex',
							justifyContent: 'space-between',
							alignItems: 'center',
							marginBottom: '10px',
							marginTop: '20px'
						}}>
							<div className={classes.headerInfo}>
								<h3 style={{ margin: 0 }}>
									📦 {isArchiveMode ? 'Архів залишків' : 'Залишки на складі'}:
									{archiveStatus}
								</h3>

							</div>
						</div>

						<div className={classes.headerActions}>
							<button
								onClick={(e) => {
									e.stopPropagation();
									handlePrintStock(visibleStock);
								}}
								className={classes.btnPrint}
							>
								🖨️ Показати Склад
							</button>

							<button
								onClick={(e) => {
									e.stopPropagation();
									handleExportStockToCSV(visibleStock);
								}}
								className={`${classes.btnExport}`}
							>
								📥 Експорт Excel (CSV) Склад
							</button>
						</div>

						{/* Заголовок-кнопка для згортання */}
						<h3
							onClick={() => toggleTable('remainingInStock')}
							className={classes.tableHeaderToggle}
						>
						</h3>
						<button
							className={classes.btnToggle}
							onClick={() => setVisibleTables(prev => ({ ...prev, remainingInStock: !prev.remainingInStock }))}
						>
							<span style={{ display: 'flex', alignItems: 'center' }}>
								{visibleTables.remainingInStock ? (
									<>
										<span className={classes.arrowRed}>▲</span>
										<span>Приховати залишок на складі</span>
									</>
								) : (
									<>
										<span className={classes.arrowGreen}>▼</span>
										<span>Показати залишок на складі</span>
									</>
								)}
							</span>
						</button>
						{visibleTables.remainingInStock && (
							<table className={classes.table}>
								<thead>
									<tr>
										<th>Товари</th>
										<th className={classes.alignRight}>К-сть</th>
									</tr>
								</thead>
								<tbody>
									{(() => {

										if (visibleStock.length === 0) {
											return (
												<tr>
													<td colSpan="2" style={{ textAlign: 'center' }}>
														Склад порожній
													</td>
												</tr>
											);
										}

										return visibleStock.map((s, index) => (
											<tr key={s.id || index}>
												<td>{s.name}</td>
												<td className={classes.alignRight}>
													{/* Додаємо обгортку для кольору та перевірку */}
													<span style={{
														color: s.quantity === "не було" ? "red" : "inherit",
														fontWeight: s.quantity === "не було" ? "bold" : "normal"
													}}>
														{s.quantity}
													</span>

													{/* Одиниці виміру показуємо ЛИШЕ якщо це число (товар БУВ) */}
													{s.quantity !== "не було" && ` ${s.units}`}
												</td>
											</tr>
										));
									})()}
								</tbody>
							</table>
						)}

					</>
				)
			}

			{
				!isArchiveMode && isAdminFullAccess && (
					<button
						className={classes.btnArchive}
						style={{
							backgroundColor: '#e74c3c',
							width: 'auto',
							marginBottom: '20px',
							borderColor: '#c0392b'
						}}
						onClick={async (e) => {
							if (window.confirm("УВАГА! Всі поточні дані будуть перенесені в архів. Продовжити?")) {
								// Використовуємо currentTarget, щоб точно звернутися до кнопки
								const btn = e.currentTarget;
								btn.disabled = true;
								btn.innerText = "⏳ Зачекайте...";

								try {
									// Чекаємо завершення функції
									await archiveAllDataMonthly();

									// Якщо функція дійшла сюди без критичних збоїв
									alert("✅ Архів створено успішно!");
									window.location.reload();
								} catch (err) {
									console.error("Помилка під час архівації:", err);

									// Якщо архів все одно створився (як у вашому випадку), 
									// просто оновлюємо сторінку після попередження
									alert("⚠️ Архівацію завершено з дрібними помилками в консолі. Сторінка буде оновлена.");
									window.location.reload();
								}
							}
						}}
					>
						📦 Створити архів за поточний місяць
					</button>
				)
			}
		</div >
	);
};

const mapStateToProps = state => {
	// 1. Спочатку логуємо дані
	console.log('--- FULL INVOICES STATE:', state.invoices);
	console.log('--- FULL PRODUCTS STATE:', state.products);

	// 2. Потім повертаємо об'єкт пропсів
	return {
		hasAccount: state.inform.hasAccount,
		customerName: state.inform.customerName,
		customerId: state.inform.customerId,
		customers: state.inform.customers,
		invoices: state.invoices.invoices,
		invoicesReturn: state.invoices.invoicesReturn,
		invoicesSummary: state.invoices.summary,
		invoicesSummaryReturn: state.invoices.summaryReturn,
		stock: state.products.products,
		notifications: state.invoices.notifications,
		usedMaterials: state.invoices.usedMaterials,
		usedMaterialsHistory: state.invoices.usedMaterialsHistory || {},
		// Дані для глобального пошуку (історія ВСІХ)
		allUsedMaterialsHistory: state.invoices.allUsedMaterialsHistory || {},
		allInvoices: state.invoices.allInvoices || {},
		allInvoicesReturn: state.invoices.allInvoicesReturn || {},
		remainingMaterials: state.invoices.remainingMaterials || {},
		remainingMaterialsStart: state.invoices.remainingMaterialsStart || {}

	};
};

export default connect(mapStateToProps, {
	fetchInvoices, fetchAllInvoices, fetchAllInvoicesReturn, fetchInvoicesReturn, fetchInvoicesSummary, fetchInvoicesSummaryReturn, fetchOrderNotifications, deleteNotification, clearNotifications,
	fetchUsedMaterials, addUsedMaterial, fetchUsedMaterialsHistory, fetchUsedMaterialsHistoryAction, fetchAllUsedMaterialsHistoryAction, fetchRemainingMaterialsStart, setRemainingMaterialsStart, updateProductShortName
})(InvoicesPage);