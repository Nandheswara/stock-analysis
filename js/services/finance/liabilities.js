/**
 * Modular Liabilities Domain Service
 */

import { database } from '../../firebase-config.js';
import { 
    ref, 
    set, 
    update, 
    remove, 
    push 
} from "https://www.gstatic.com/firebasejs/11.1.0/firebase-database.js";
import { 
    getAuthenticatedUser,
    getSectionDbPath,
    findCardRefAndData
} from './helpers.js';

/**
 * Add a credit card (with month-specific outstanding)
 */
export async function addCreditCard(cardData, month) {
    const user = await getAuthenticatedUser();
    if (!user) return { success: false, error: 'Not authenticated' };

    try {
        const type = cardData.type || 'credit-card';
        const cardsRef = ref(database, getSectionDbPath(type, user.uid));
        const newRef = push(cardsRef);
        
        const balanceVal = cardData.balance !== undefined ? cardData.balance : cardData.outstandingBalance;
        const parsedBalance = parseFloat(balanceVal) || 0;

        const baseData = {
            type,
            name: cardData.name || '',
            issuer: cardData.issuer || '',
            color: cardData.color || '#ff6b6b',
            notes: cardData.notes || '',
            createdAt: Date.now(),
            createdMonth: month || new Date().toISOString().slice(0, 7),
            updatedAt: Date.now(),
            balances: {},
            paymentStatusByMonth: {},
            outstandingBalance: parsedBalance
        };
        if (cardData.importFingerprint) {
            baseData.importFingerprint = String(cardData.importFingerprint);
        }

        const isInsurance = type === 'insurance';

        if (!isInsurance) {
            baseData.dueDate = cardData.dueDate || '';
            baseData.expenseDate = cardData.expenseDate || '';
            
            // Check for loan-specific fields
            if (type === 'loan') {
                baseData.loanStartMonth = cardData.loanStartMonth || '';
                baseData.tenure = parseInt(cardData.tenure) || 0;
                baseData.interestRate = parseFloat(cardData.interestRate) || 0;
                baseData.loanType = cardData.loanType || 'credit-card-emi';
                baseData.processingFee = parseFloat(cardData.processingFee) || 0;
                baseData.totalLoanAmount = parseFloat(cardData.totalLoanAmount) || 0;
            } else {
                baseData.creditLimit = parseFloat(cardData.creditLimit) || 0;
            }
        } else {
            baseData.premiumTerm = cardData.premiumTerm || 'yearly';
            baseData.dueDate = cardData.dueDate || '';
            baseData.insuranceCategory = cardData.insuranceCategory || '';
            baseData.policyNumber = cardData.policyNumber || '';
            baseData.insuranceStartDate = cardData.insuranceStartDate || '';
            baseData.insuranceValidUpto = cardData.insuranceValidUpto || '';
            baseData.coverageAmount = parseFloat(cardData.coverageAmount) || 0;
            baseData.insuranceStatus = cardData.insuranceStatus || '';
        }

        if (month) {
            baseData.balances[month] = parsedBalance;
            baseData.paymentStatusByMonth[month] = cardData.isPaid || false;
            if (type === 'credit-card') {
                baseData.monthlyLimits = {
                    [month]: parseFloat(cardData.creditLimit) || 0
                };
            }
            if (isInsurance) {
                baseData.insuranceByMonth = {
                    [month]: {
                        insuranceCategory: cardData.insuranceCategory || '',
                        policyNumber: cardData.policyNumber || '',
                        insuranceStartDate: cardData.insuranceStartDate || '',
                        insuranceValidUpto: cardData.insuranceValidUpto || '',
                        coverageAmount: parseFloat(cardData.coverageAmount) || 0,
                        insuranceStatus: cardData.insuranceStatus || '',
                        notes: cardData.notes || '',
                        issuer: cardData.issuer || ''
                    }
                };
            }
        }

        await set(newRef, baseData);
        return { success: true, id: newRef.key };
    } catch (error) {
        return { success: false, error: error.message };
    }
}

/**
 * Update a credit card
 */
export async function updateCreditCard(cardId, updates, month) {
    const user = await getAuthenticatedUser();
    if (!user) return { success: false, error: 'Not authenticated' };

    try {
        const record = await findCardRefAndData(user.uid, cardId);
        if (!record) {
            return { success: false, error: 'Card or loan record not found' };
        }

        const { ref: cardRef, card } = record;
        const isInsuranceUpdate = card.type === 'insurance';

        const updateData = { updatedAt: Date.now() };

        if (updates.name !== undefined) updateData.name = updates.name;
        if (updates.issuer !== undefined) updateData.issuer = updates.issuer;
        if (updates.color !== undefined) updateData.color = updates.color;
        if (updates.notes !== undefined) updateData.notes = updates.notes;
        if (updates.expenseDate !== undefined) updateData.expenseDate = updates.expenseDate;
        
        if (!isInsuranceUpdate) {
            if (updates.creditLimit !== undefined) {
                const parsedLimit = parseFloat(updates.creditLimit) || 0;
                updateData.creditLimit = parsedLimit;
                if (month) {
                    updateData[`monthlyLimits/${month}`] = parsedLimit;
                }
            }
            if (updates.cashback !== undefined && month) {
                updateData[`cashbacks/${month}`] = parseFloat(updates.cashback) || 0;
            }
            if (updates.dueDate !== undefined) updateData.dueDate = updates.dueDate;
        } else {
            if (updates.premiumTerm !== undefined) updateData.premiumTerm = updates.premiumTerm;
            if (updates.dueDate !== undefined) updateData.dueDate = updates.dueDate;
            if (!month) {
                if (updates.insuranceCategory !== undefined) updateData.insuranceCategory = updates.insuranceCategory;
                if (updates.policyNumber !== undefined) updateData.policyNumber = updates.policyNumber;
                if (updates.insuranceStartDate !== undefined) updateData.insuranceStartDate = updates.insuranceStartDate;
                if (updates.insuranceValidUpto !== undefined) updateData.insuranceValidUpto = updates.insuranceValidUpto;
                if (updates.coverageAmount !== undefined) updateData.coverageAmount = parseFloat(updates.coverageAmount) || 0;
                if (updates.insuranceStatus !== undefined) updateData.insuranceStatus = updates.insuranceStatus;
            }
        }

        if (updates.loanStartMonth !== undefined && !isInsuranceUpdate) {
            updateData.loanStartMonth = updates.loanStartMonth;
        }
        if (updates.tenure !== undefined && !isInsuranceUpdate) {
            updateData.tenure = parseInt(updates.tenure) || 0;
        }
        if (updates.interestRate !== undefined && !isInsuranceUpdate) {
            updateData.interestRate = parseFloat(updates.interestRate) || 0;
        }
        if (updates.loanType !== undefined && !isInsuranceUpdate) {
            updateData.loanType = updates.loanType;
        }
        if (updates.processingFee !== undefined && !isInsuranceUpdate) {
            updateData.processingFee = parseFloat(updates.processingFee) || 0;
        }
        if (updates.totalLoanAmount !== undefined && !isInsuranceUpdate) {
            updateData.totalLoanAmount = parseFloat(updates.totalLoanAmount) || 0;
        }

        const balanceVal = updates.balance !== undefined ? updates.balance : updates.outstandingBalance;
        if (balanceVal !== undefined) {
            const parsedBalance = parseFloat(balanceVal) || 0;
            if (month) {
                updateData[`balances/${month}`] = parsedBalance;
            }
            updateData.outstandingBalance = parsedBalance;
        }
        if (month) {
            updateData[`deletedMonths/${month}`] = null;
        }
        if (updates.isPaid !== undefined && month) {
            updateData[`paymentStatusByMonth/${month}`] = Boolean(updates.isPaid);
        }

        if (isInsuranceUpdate && month) {
            if (updates.insuranceCategory !== undefined) updateData[`insuranceByMonth/${month}/insuranceCategory`] = updates.insuranceCategory;
            if (updates.policyNumber !== undefined) updateData[`insuranceByMonth/${month}/policyNumber`] = updates.policyNumber;
            if (updates.insuranceStartDate !== undefined) updateData[`insuranceByMonth/${month}/insuranceStartDate`] = updates.insuranceStartDate;
            if (updates.insuranceValidUpto !== undefined) updateData[`insuranceByMonth/${month}/insuranceValidUpto`] = updates.insuranceValidUpto;
            if (updates.coverageAmount !== undefined) updateData[`insuranceByMonth/${month}/coverageAmount`] = parseFloat(updates.coverageAmount) || 0;
            if (updates.insuranceStatus !== undefined) updateData[`insuranceByMonth/${month}/insuranceStatus`] = updates.insuranceStatus;
            if (updates.notes !== undefined) updateData[`insuranceByMonth/${month}/notes`] = updates.notes;
            if (updates.issuer !== undefined) updateData[`insuranceByMonth/${month}/issuer`] = updates.issuer;
        }

        await update(cardRef, updateData);
        return { success: true };
    } catch (error) {
        return { success: false, error: error.message };
    }
}

/**
 * Delete a credit card, loan, expense, or insurance record completely
 */
export async function deleteCreditCard(cardId) {
    const user = await getAuthenticatedUser();
    if (!user) return { success: false, error: 'Not authenticated' };

    try {
        const record = await findCardRefAndData(user.uid, cardId);
        if (!record) {
            return { success: false, error: 'Record not found' };
        }
        await remove(record.ref);
        return { success: true };
    } catch (error) {
        return { success: false, error: error.message };
    }
}

/**
 * Delete only the selected month's balances/payments for credit card, loan, expense or insurance.
 * If no monthly balances remain, deletes the entire record.
 */
export async function deleteCreditCardForMonth(cardId, month) {
    const user = await getAuthenticatedUser();
    if (!user) return { success: false, error: 'Not authenticated' };
    if (!month) return { success: false, error: 'Month is required' };

    try {
        const record = await findCardRefAndData(user.uid, cardId);
        if (!record) {
            return { success: false, error: 'Record not found' };
        }

        const { ref: cardRef, card } = record;
        const balances = card.balances && typeof card.balances === 'object' ? card.balances : null;
        const insuranceByMonth = card.insuranceByMonth && typeof card.insuranceByMonth === 'object' ? card.insuranceByMonth : null;
        const monthlyEmis = card.monthlyEmis && typeof card.monthlyEmis === 'object' ? card.monthlyEmis : null;

        const hasBalance = balances && balances[month] !== undefined;
        const hasInsuranceMonth = insuranceByMonth && insuranceByMonth[month] !== undefined;
        const hasEmi = monthlyEmis && monthlyEmis[month] !== undefined;

        // Legacy record handling
        if (!balances && !insuranceByMonth && !monthlyEmis) {
            const legacyMonth = card.createdMonth || null;
            if (legacyMonth && legacyMonth !== month) {
                return { success: true, removedMonth: false, deletedWholeRecord: false };
            }
            await remove(cardRef);
            return { success: true, removedMonth: true, deletedWholeRecord: true };
        }

        if (!hasBalance && !hasInsuranceMonth && !hasEmi) {
            if (card.type === 'insurance') {
                const updates = {
                    [`deletedMonths/${month}`]: true,
                    updatedAt: Date.now()
                };
                await update(cardRef, updates);
                return { success: true, removedMonth: true, deletedWholeRecord: false };
            }
            return { success: true, removedMonth: false, deletedWholeRecord: false };
        }

        const allMonths = new Set([
            ...Object.keys(balances || {}),
            ...Object.keys(insuranceByMonth || {}),
            ...Object.keys(monthlyEmis || {})
        ]);
        const remainingMonths = Array.from(allMonths).filter((key) => key !== month);
        if (remainingMonths.length === 0) {
            await remove(cardRef);
            return { success: true, removedMonth: true, deletedWholeRecord: true };
        }

        const updates = {
            [`balances/${month}`]: null,
            [`paymentStatusByMonth/${month}`]: null,
            [`deletedMonths/${month}`]: true,
            updatedAt: Date.now()
        };

        if (card.type === 'insurance') {
            updates[`insuranceByMonth/${month}`] = null;
        }
        if (card.type === 'loan') {
            updates[`monthlyEmis/${month}`] = null;
        }

        const legacyMonth = card.createdMonth || null;
        if (legacyMonth === month && remainingMonths.length > 0) {
            updates.createdMonth = remainingMonths.sort()[0];
        }

        await update(cardRef, updates);
        return { success: true, removedMonth: true, deletedWholeRecord: false };
    } catch (error) {
        return { success: false, error: error.message };
    }
}

export function calculateAmortizationSchedule(
    principal, 
    annualRate, 
    tenureMonths, 
    processingFee = 0, 
    loanType = '', 
    interestMethod = 'reducing'
) {
    const p = Math.max(0, parseFloat(principal) || 0);
    const rate = Math.max(0, parseFloat(annualRate) || 0);
    const tenure = Math.max(1, parseInt(tenureMonths) || 1);
    const fee = Math.max(0, parseFloat(processingFee) || 0);

    const monthlyRate = (rate / 12) / 100;
    const isCcEmi = (loanType === 'credit-card-emi');
    const isBullet = (loanType === 'gold-loan' || loanType === 'bullet-loan');
    const isFlat = (loanType === 'flat-rate-loan' || interestMethod === 'flat');

    const schedule = [];
    let remainingPrincipal = p;

    let standardEmi = 0;
    if (isFlat) {
        const monthlyInterest = p * monthlyRate;
        const monthlyPrincipal = p / tenure;
        standardEmi = monthlyPrincipal + monthlyInterest;
    } else if (!isBullet) {
        if (monthlyRate > 0 && tenure > 0) {
            standardEmi = (p * monthlyRate * Math.pow(1 + monthlyRate, tenure)) / 
                          (Math.pow(1 + monthlyRate, tenure) - 1);
        } else {
            standardEmi = tenure > 0 ? (p / tenure) : 0;
        }
    }

    for (let i = 1; i <= tenure; i++) {
        const startBalance = remainingPrincipal;
        let interest = startBalance * monthlyRate;
        let emi = 0;
        let principalPaid = 0;

        if (isBullet) {
            if (i === tenure) {
                principalPaid = startBalance;
                emi = interest + principalPaid;
            } else {
                principalPaid = 0;
                emi = interest;
            }
        } else if (isFlat) {
            interest = p * monthlyRate;
            principalPaid = Math.min(startBalance, p / tenure);
            emi = principalPaid + interest;
        } else {
            emi = standardEmi;
            principalPaid = Math.min(startBalance, Math.max(0, emi - interest));
        }

        const gst = isCcEmi ? (interest * 0.18) : 0;
        remainingPrincipal = Math.max(0, startBalance - principalPaid);

        let extraCharges = 0;
        if (i === 1 && fee > 0) {
            extraCharges = isCcEmi ? (fee + (fee * 0.18)) : fee;
        }

        schedule.push({
            monthIndex: i,
            startBalance,
            emi,
            principalPaid,
            interestPaid: interest,
            gstOnInterest: gst,
            endBalance: remainingPrincipal,
            totalOutflow: emi + gst + extraCharges
        });
    }

    return schedule;
}

/**
 * Save exact actual cashback for a card in a given month
 */
export async function saveCardMonthlyCashback(cardId, month, amount) {
    const user = await getAuthenticatedUser();
    if (!user) return { success: false, error: 'Not authenticated' };

    try {
        const record = await findCardRefAndData(user.uid, cardId);
        if (!record) return { success: false, error: 'Card not found' };
        const { ref: cardRef } = record;
        const parsed = parseFloat(amount) || 0;
        await update(cardRef, {
            [`cashbacks/${month}`]: parsed,
            updatedAt: Date.now()
        });
        return { success: true };
    } catch (err) {
        return { success: false, error: err.message };
    }
}


